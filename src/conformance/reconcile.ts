import { callKey, compare, type Graph, type Location, type Unresolved } from "../model.ts";

export function byLocation(a: Location, b: Location) {
	return compare(a.file, b.file) || a.line - b.line || a.column - b.column;
}

export function identity(site: Unresolved) {
	// Fallback edges may omit the enclosing declaration. Preserve it on the
	// original import alternatives, but join the edge using their common site.
	return site.kind === "CALLS" ? callKey(site)
		: JSON.stringify([site.file, site.line, site.column, site.kind, site.importKind, site.specifier]);
}

type Edge = Graph["edges"][number];
type Observations = { unresolved: Unresolved[]; fallbackEdges: Edge[] };
type Group = { observations: Observations; alternatives: Map<string, Unresolved> };

function alternative(site: Unresolved) {
	if (site.kind === "IMPORTS") return JSON.stringify([site.from, site.reason]);
	return JSON.stringify([site.reason, site.destination, site.evidence]);
}

// All keys are local to one graph and use original source identities.
// A group can have multiple admissible explanations for the same occurrence.
export function reconcile(graph: Graph) {
	const groups = new Map<string, Group>();
	function groupFor(site: Unresolved) {
		const key = identity(site);
		let group = groups.get(key);
		if (!group) {
			group = { observations: { unresolved: [], fallbackEdges: [] }, alternatives: new Map() };
			groups.set(key, group);
		}
		return group;
	}
	for (const raw of graph.unresolved ?? []) {
		const group = groupFor(raw);
		group.observations.unresolved.push(raw);
		const site = { ...raw };
		if (site.kind === "CALLS" && site.evidence?.signatureCandidates) {
			const signatureCandidates = site.evidence.signatureCandidates.toSorted((a, b) =>
				byLocation(a, b) || compare(JSON.stringify(a), JSON.stringify(b)));
			site.evidence = { ...site.evidence, signatureCandidates };
		}
		group.alternatives.set(alternative(site), site);
	}

	// Wait for all callers before resolving an omitted context. A later
	// conflicting declaration would make a first-match merge order-dependent.
	for (const { alternatives } of groups.values()) {
		if (alternatives.size < 2) continue;
		for (const [key, site] of alternatives) {
			if (site.kind !== "IMPORTS" || site.from) continue;
			const callers = [...alternatives.values()].filter(other => other.reason === site.reason && other.from);
			if (callers.length === 1) alternatives.delete(key);
		}
	}

	const confirmed = new Map<string, { edge: Edge; observations: Edge["evidence"] }>();
	for (const edge of graph.edges) {
		for (const site of edge.evidence) {
			const form = site.import;
			if (form?.resolution === "relative-path") {
				const fallback: Unresolved = {
					file: site.file, line: site.line, column: site.column, kind: "IMPORTS",
					importKind: form.kind, specifier: form.specifier, reason: "relative-path",
				};
				const group = groupFor(fallback);
				group.observations.fallbackEdges.push({ ...edge, evidence: [site] });
				// A package-only reason cannot account for a guessed local path.
				if (group.observations.fallbackEdges.length === 1 &&
					group.observations.unresolved.every(s => s.reason === "unknown-package")) {
					group.alternatives.set(alternative(fallback), fallback);
				}
				continue;
			}
			const key = JSON.stringify([edge.from, edge.to, edge.kind, site.file, site.line, site.column, site.endLine, site.endColumn,
				form?.kind, form?.specifier]);
			const existing = confirmed.get(key);
			if (existing) existing.observations.push(site);
			else confirmed.set(key, { edge, observations: [site] });
		}
	}
	return { groups: groups.values(), confirmed: confirmed.values() };
}
