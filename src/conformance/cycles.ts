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

// Keep each unassigned file distinct until testing a possible cycle.
type Vertex = string | Ownership;
type PossibleEdge = { from: Vertex; to: Vertex };

function usable(owner: Ownership) {
	return owner.state === "assigned" || owner.state === "unassigned";
}

function vertex(owner: Ownership): Vertex {
	return owner.state === "assigned" ? owner.candidates[0] : owner;
}

function canClose(edge: PossibleEdge, selected: Set<string>, graph: Adjacency, uncertain: PossibleEdge[]) {
	const sources = typeof edge.from === "string" ? [edge.from] : selected;
	const targets = typeof edge.to === "string" ? [edge.to] : selected;
	for (const from of sources) {
		for (const to of targets) {
			if (from === to) continue;
			// Fix both endpoints for the whole return path. A different free
			// source can start the path at 'to', and a free target can end it
			// at 'from'. This skips unnecessary intermediate steps.
			const fixed = (v: Vertex) => typeof v === "string" ? v :
				v === edge.from ? from : v === edge.to ? to : undefined;
			const extra: Adjacency = new Map();
			const starts: [string, Vertex][] = [[to, to]];
			const ends = new Map<string, Set<Vertex>>();
			for (const other of uncertain) {
				const a = fixed(other.from), b = fixed(other.to);
				if (a === undefined && b === undefined) return true;
				if (a === undefined) starts.push([b!, other.from]);
				else if (b === undefined) {
					if (!ends.has(a)) ends.set(a, new Set());
					ends.get(a)!.add(other.to);
				} else link(extra, a, b);
			}
			for (const [start, used] of starts) {
				const reached = new Set([start]);
				for (const id of reached) {
					if (id === from) return true;
					// The same free file cannot supply both ends with different owners.
					for (const end of ends.get(id) ?? []) if (end !== used) return true;
					for (const next of graph.get(id) ?? []) reached.add(next);
					for (const next of extra.get(id) ?? []) reached.add(next);
				}
			}
		}
	}
	return false;
}

export function cycles(rule: Extract<Constraint, { type: "acyclic" }>, policy: Policy, index: EvidenceIndex) {
	const { bindings } = index;
	const selected = new Set(rule.components ?? Object.keys(policy.components));
	const active = [...selected].filter((id) => bindings.members.get(id)!.length);
	const { matches } = relationships(rule);
	const confirmed: Adjacency = new Map();
	const uncertain: PossibleEdge[] = [];
	const edges = new Map<string, Map<string, ComponentEdge>>();
	const eligible = (owner: Ownership) => !owner.candidates.length || owner.candidates.some((id) => selected.has(id));
	const { content } = bindings;
	let partial = selected.size > 1 && (content.unbounded ||
		[...content.files].some(file => file.ownership && eligible(file.ownership)) ||
		content.missing.some(({ record }) => record?.ownership?.candidates.some(id => selected.has(id))));
	for (const occurrence of index.occurrences) {
		if (!matches(occurrence.kind, occurrence.site.import?.kind)) continue;
		const a = occurrence.source.record!.ownership!, b = occurrence.target.record?.ownership;
		if (!b || a === b || !eligible(a) || !eligible(b)) continue;
		if (!usable(a) || !usable(b)) {
			// Disputed bindings remain separate from the possible projection.
			if (selected.size > 1) partial = true;
			continue;
		}
		if (a.state === "unassigned" || b.state === "unassigned") {
			uncertain.push({ from: vertex(a), to: vertex(b) });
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
	const coverage = cycleCoverage(index, matches, eligible, selected, confirmed, uncertain);
	return { violations, unresolved: coverage.unresolved, partial: partial || coverage.partial, applicable: active.length >= 2 };
}

function cycleCoverage(
	index: EvidenceIndex,
	matches: ReturnType<typeof relationships>["matches"],
	eligible: (owner: Ownership) => boolean,
	selected: Set<string>,
	confirmed: Adjacency,
	uncertain: PossibleEdge[],
) {
	if (selected.size < 2 || (!uncertain.length && !index.unresolved.length)) return { partial: false, unresolved: [] };
	let partial = false;
	const possible: Adjacency = new Map();
	for (const [from, targets] of confirmed) possible.set(from, new Set(targets));
	const files = new Set<Vertex>();
	const callable = new Set<Vertex>();
	for (const element of index.elements) {
		const owner = element.record?.ownership;
		if (!owner || !eligible(owner) || !usable(owner)) continue;
		if (element.kind === "file") files.add(vertex(owner));
		if (canReceive(element.kind, "CALLS")) callable.add(vertex(owner));
	}
	for (const { record } of index.bindings.content.callTargets) {
		const owner = record?.ownership;
		if (record?.possibleOnly && !owner?.candidates.length) continue;
		if (owner && eligible(owner) && usable(owner)) callable.add(vertex(owner));
	}
	const unknown = new Map<Vertex, Map<string, { sites: Unresolved[]; edges: PossibleEdge[] }>>();
	for (const { source, site, targetFile, candidates } of index.unresolved) {
		if (site.reason === "unknown-package" || !matches(site.kind, site.kind === "IMPORTS" ? site.importKind : undefined)) continue;
		const owner = source.record!.ownership!;
		if (!eligible(owner)) continue;
		const bounded = candidates ?? (targetFile ? [targetFile] : undefined);
		const owners = bounded?.flatMap((element) => {
			const target = element.record?.ownership;
			return target && target !== owner && eligible(target) ? [target] : [];
		});
		if (owners && !owners.length) continue;
		if (!usable(owner)) {
			partial = true;
			continue;
		}
		if (owners?.some((target) => !usable(target))) partial = true;
		const from = vertex(owner);
		if (!unknown.has(from)) unknown.set(from, new Map());
		const byTarget = unknown.get(from)!;
		const local = site.kind === "CALLS" && site.destination === "project-local";
		const key = candidates ? JSON.stringify(candidates.map((e) => e.id))
			: targetFile ? "file:" + targetFile.path : local ? "project-local" : site.kind;
		if (!byTarget.has(key)) {
			const edges: PossibleEdge[] = [];
			const targets = owners ? new Set(owners.filter(usable).map(vertex)) : site.kind === "IMPORTS" || local ? files : callable;
			for (const to of targets) {
				if (to === from) continue;
				const edge = { from, to };
				edges.push(edge);
				if (typeof from === "string" && typeof to === "string") link(possible, from, to);
				else uncertain.push(edge);
			}
			byTarget.set(key, { sites: [], edges });
		}
		byTarget.get(key)!.sites.push(site);
	}
	const groupOf = new Map<string, string>();
	for (const group of groups(possible)) for (const id of group) groupOf.set(id, group[0]);
	const relevant = (edge: PossibleEdge) => {
		const { from, to } = edge;
		if (typeof from === "string" && typeof to === "string" && groupOf.has(from) && groupOf.get(from) === groupOf.get(to)) return true;
		return uncertain.length > 0 && canClose(edge, selected, possible, uncertain);
	};
	if (uncertain.some(relevant)) partial = true;
	const unresolved: Unresolved[] = [];
	for (const byTarget of unknown.values()) {
		for (const { sites, edges } of byTarget.values()) {
			if (edges.some(relevant)) unresolved.push(...sites);
		}
	}
	return { unresolved, partial: partial || unresolved.length > 0 };
}
