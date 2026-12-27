import { included } from "../mapping.ts";
import { compare, type ComponentEdge, type Cycle, type Ownership, type Unresolved } from "../model.ts";
import { canReceive, type Constraint, type Policy } from "../policy.ts";
import { relationships, type EvidenceIndex } from "./evidence.ts";

type Adjacency = Map<string, Set<string>>;

function link(graph: Adjacency, from: string, to: string) {
	if (!graph.has(from)) graph.set(from, new Set());
	graph.get(from)!.add(to);
}
function reverse(graph: Adjacency) {
	const incoming: Adjacency = new Map();
	for (const [from, destinations] of graph) {
		for (const to of destinations) link(incoming, to, from);
	}
	return incoming;
}

// Two iterative depth-first passes keep long dependency chains off the call stack.
function groups(graph: Adjacency) {
	const incoming = reverse(graph);
	const visited = new Set<string>();
	const finish: string[] = [];
	for (const start of graph.keys()) {
		const stack = [{ id: start, returning: false }];
		while (stack.length) {
			const { id, returning } = stack.pop()!;
			if (returning) finish.push(id);
			else if (!visited.has(id)) {
				visited.add(id);
				stack.push({ id, returning: true });
				for (const next of graph.get(id) ?? []) stack.push({ id: next, returning: false });
			}
		}
	}
	const result: string[][] = [];
	while (finish.length) {
		const stack = [finish.pop()!];
		const members: string[] = [];
		while (stack.length) {
			const id = stack.pop()!;
			if (!visited.delete(id)) continue;
			members.push(id);
			for (const next of incoming.get(id) ?? []) stack.push(next);
		}
		if (members.length > 1) result.push(members.sort(compare));
	}
	return result.sort((a, b) => compare(a[0], b[0]));
}

function witness(start: string, edges: ComponentEdge[]) {
	// Reverse BFS gives the shortest distance back to start. Following descending
	// distances in ID order breaks equal-length ties by the entire path.
	const incoming: Adjacency = new Map();
	const outgoing = new Map<string, ComponentEdge[]>();
	for (const edge of edges) {
		link(incoming, edge.to, edge.from);
		if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
		outgoing.get(edge.from)!.push(edge);
	}
	const distance = new Map([[start, 0]]);
	const queue = [start];
	for (const id of queue) {
		for (const previous of incoming.get(id) ?? []) {
			if (distance.has(previous)) continue;
			distance.set(previous, distance.get(id)! + 1);
			queue.push(previous);
		}
	}
	const path: ComponentEdge[] = [];
	let current = start;
	do {
		const best = outgoing.get(current)!.reduce((a, b) => distance.get(a.to)! <= distance.get(b.to)! ? a : b);
		path.push({ from: current, to: best.to, evidence: [best.evidence[0]] });
		current = best.to;
	} while (current !== start);
	return path;
}

export function cycles(rule: Extract<Constraint, { type: "acyclic" }>, policy: Policy, index: EvidenceIndex) {
	const { bindings } = index;
	const selected = new Set(rule.components ?? Object.keys(policy.components));
	const active = [...selected].filter((id) => bindings.members.get(id)!.length);
	const { matches } = relationships(rule);
	const confirmed: Adjacency = new Map();
	const edges = new Map<string, Map<string, ComponentEdge>>();
	const eligible = (owner: Ownership) => !owner.candidates.length || owner.candidates.some((id) => selected.has(id));
	let partial = selected.size > 1 && (index.gaps.unbounded ||
		[...index.gaps.missing].some((file) => [...selected].some((id) => included(file, policy.components[id]))));
	for (const occurrence of index.occurrences) {
		if (!matches(occurrence.kind, occurrence.site.import?.kind)) continue;
		const a = occurrence.source.record!.ownership!, b = occurrence.target.record?.ownership;
		if (!b || a === b || !eligible(a) || !eligible(b)) continue;
		if (a.state !== "assigned" || b.state !== "assigned") {
			if (selected.size > 1) partial = true;
			continue;
		}
		const from = a.candidates[0], to = b.candidates[0];
		if (from === to) continue;
		link(confirmed, from, to);
		if (!edges.has(from)) edges.set(from, new Map());
		const outgoing = edges.get(from)!;
		if (!outgoing.has(to)) outgoing.set(to, { from, to, evidence: [] });
		outgoing.get(to)!.evidence.push(occurrence);
	}
	const violations: Cycle[] = groups(confirmed).map((members) => {
		const group = new Set(members);
		const internal = members.flatMap((id) =>
			[...edges.get(id)!.values()].filter((e) => group.has(e.to)).sort((a, b) => compare(a.to, b.to)),
		);
		return { members, edges: internal, witness: witness(members[0], internal) };
	});

	// Only the second projection may include unresolved destinations.
	const callable = new Set<string>();
	for (const element of index.elements) {
		const owner = element.record?.ownership;
		if (owner?.state === "assigned" && selected.has(owner.candidates[0]) && canReceive(element.kind, "CALLS")) {
			callable.add(owner.candidates[0]);
		}
	}
	const unknown = new Map<string, { imports: Unresolved[]; calls: Unresolved[] }>();
	for (const { source, site } of index.unresolved) {
		if (site.reason === "unknown-package" || !matches(site.kind, site.kind === "IMPORTS" ? site.importKind : undefined)) continue;
		const owner = source.record!.ownership!;
		if (!eligible(owner) || selected.size < 2) continue;
		if (owner.state !== "assigned") {
			partial = true;
			continue;
		}
		const from = owner.candidates[0];
		if (!unknown.has(from)) unknown.set(from, { imports: [], calls: [] });
		const sites = unknown.get(from)!;
		if (site.kind === "IMPORTS") sites.imports.push(site);
		else sites.calls.push(site);
	}
	const unresolved: Unresolved[] = [];
	if (unknown.size) {
		const possible: Adjacency = new Map();
		for (const [from, targets] of confirmed) possible.set(from, new Set(targets));
		for (const [from, sites] of unknown) {
			const targets = sites.imports.length ? active : callable;
			for (const to of targets) if (to !== from) link(possible, from, to);
		}
		for (const group of groups(possible)) {
			for (const id of group) {
				const sites = unknown.get(id);
				if (!sites) continue;
				for (const site of sites.imports) unresolved.push(site);
				if (group.some((to) => to !== id && callable.has(to))) {
					for (const site of sites.calls) unresolved.push(site);
				}
			}
		}
	}
	return { violations, unresolved, partial: partial || unresolved.length > 0, applicable: active.length >= 2 };
}
