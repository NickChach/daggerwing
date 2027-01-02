import { rebase, type Bindings } from "../mapping.ts";
import { callKey, compare, type CallSignature, type Endpoint, type Graph, type Location, type Occurrence, type Unresolved } from "../model.ts";
import { alternatives, defaultRelationships, type Constraint } from "../policy.ts";
import { byLocation, identity, reconcile } from "./reconcile.ts";

function byOccurrence(a: Occurrence, b: Occurrence) {
	return byLocation(a.site, b.site) || compare(a.kind, b.kind) || compare(a.source.id, b.source.id) ||
		compare(a.target.id, b.target.id) || compare(JSON.stringify(a.site.import ?? null), JSON.stringify(b.site.import ?? null));
}

function library(origin: string) {
	return origin === "standard-library" || origin === "node-builtin" || origin === "external-dependency";
}

// A contract can settle the static dependency without identifying the runtime callable.
function mayHideLocalCall({ destination, reason, evidence }: Extract<Unresolved, { kind: "CALLS" }>) {
	if (library(destination)) return false;
	if (destination !== "dynamic" || reason !== "no-local-target" || !evidence) return true;

	const { signature, signatureCandidates = [], basis } = evidence;
	const signatures = signature ? [signature, ...signatureCandidates] : signatureCandidates;
	if (!signatures.length) return true;
	if (signatures.every((s) => library(s.origin))) return false;

	// Metalmark reports typed object members as runtime values or ambiguous receivers.
	if (basis !== "parameter" && basis !== "runtime-value" && basis !== "ambiguous-receiver") return true;
	return !signatures.every((s) => s.origin === "project-local" &&
		(s.kind === "FunctionType" || s.kind === "CallSignature" || s.kind === "MethodSignature"));
}

// Metalmark reports disabled or failed content mapping separately from missing
// inventory. The file can still be owned while its outgoing evidence is missing.
const mapperFailures = new Set([
	"TS18068", "TS18099", "TS18069", "TS18073", "TS18081", "TS18082", "TS18083",
	"vue6", "vue7", "MISSING_SOURCE_MAPPING",
]);

// Metalmark reports diagnostic codes without a parser phase. Limit this to
// syntax failures that can swallow source text or disrupt parser recovery.
const parseFailures = new Set([
	"TS1002", "TS1003", "TS1005", "TS1010", "TS1109", "TS1127", "TS1128",
	"TS1136", "TS1160", "TS1161", "TS1381", "TS17002", "TS17008", "TS17014", "TS17015",
]);

export function evidence(root: string, graph: Graph, bindings: Bindings) {
	const path = (file: string) => rebase(root, graph.configPath, file);
	const signature = (s: CallSignature) => s.origin === "project-local" ? { ...s, file: path(s.file) } : s;
	const nodes = new Map<string, Endpoint>();
	const files = new Map<string, Endpoint>();
	for (const [source, record] of bindings.bySource) {
		files.set(source, { kind: "file", name: source, id: "file:" + source, record, path: record.file });
	}
	for (const node of graph.nodes) {
		const record = node.file ? bindings.bySource.get(node.file) : undefined;
		const endpoint = { ...node, record, path: record?.file ?? (node.file && path(node.file)) };
		nodes.set(node.id, endpoint);
		if (node.kind === "file" && node.file && record) files.set(node.file, endpoint);
	}
	const elements = [...files.values(), ...Array.from(nodes.values()).filter((e) => e.kind !== "file" || !e.record)];
	const { confirmed, groups } = reconcile(graph);
	const occurrences = [];
	for (const { edge, observations } of confirmed) {
		const source = nodes.get(edge.from)!;
		if (!source.record?.ownership) continue;
		const target = nodes.get(edge.to)!;
		// Different resolution methods can establish the same dependency.
		observations.sort((a, b) => compare(a.import?.resolution ?? "", b.import?.resolution ?? ""));
		const original = observations[0];
		const site = { ...original, file: path(original.file) };
		occurrences.push({ source, target, kind: edge.kind, site, observations });
	}
	occurrences.sort(byOccurrence);
	const implementations = new Map((graph.callImplementations ?? []).map((group) => [callKey(group), group]));
	const unresolved = [];
	for (const { observations, alternatives } of groups) {
		for (const site of alternatives.values()) {
			const file = files.get(site.file);
			if (!file?.record?.ownership) continue;
			if (site.kind === "CALLS") {
				if (!mayHideLocalCall(site)) continue;
				// Metalmark may supply a file caller for top-level implementation
				// groups where the unresolved site has no enclosing declaration.
				const group = implementations.get(callKey(site)) ?? (!site.from
					? implementations.get(callKey({ ...site, from: file.id })) : undefined);
				if (group) {
					const { basis, resolution, exhaustive, limitations } = group;
					const candidates = group.candidates.map((c) => ({ ...c, file: path(c.file) }))
						.sort((a, b) => byLocation(a, b) || compare(a.id, b.id));
					site.implementation = { basis, resolution, exhaustive, candidates, limitations: limitations?.toSorted(compare) };
				}
				if (site.evidence) {
					const { signature: declared, signatureCandidates } = site.evidence;
					site.evidence = {
						...site.evidence,
						signature: declared && signature(declared),
						signatureCandidates: signatureCandidates?.map(signature),
					};
				}
			}
			const declaration = site.kind === "CALLS" && site.from ? nodes.get(site.from) : undefined;
			const targetFile = site.kind === "CALLS" && site.destination === "project-local" && site.evidence?.declaration
				? files.get(site.evidence.declaration.file) : undefined;
			const candidates = site.kind === "CALLS" && site.implementation?.exhaustive
				? site.implementation.candidates.map((c) => nodes.get(c.id)!) : undefined;
			site.file = file.record.file;
			if (site.kind === "CALLS" && site.evidence?.declaration) {
				const location = site.evidence.declaration;
				site.evidence.declaration = { ...location, file: path(location.file) };
			}
			unresolved.push({ site, source: declaration?.record === file.record ? declaration : file, targetFile, candidates, observations });
		}
	}
	unresolved.sort((a, b) => byLocation(a.site, b.site) || compare(identity(a.site), identity(b.site)) ||
		compare(a.source.id, b.source.id) || compare(JSON.stringify(a.site), JSON.stringify(b.site)));
	const gaps = { unbounded: bindings.gaps.unbounded, missing: new Set(bindings.gaps.missing) };
	for (const diagnostic of graph.diagnostics ?? []) {
		if (!mapperFailures.has(diagnostic.code) && !parseFailures.has(diagnostic.code)) continue;
		const file = diagnostic.file && files.get(diagnostic.file);
		if (!file) gaps.unbounded = true;
		else if (file.record?.ownership) gaps.missing.add(file.record.file);
	}
	return { elements, occurrences, unresolved, bindings, gaps };
}

export type EvidenceIndex = ReturnType<typeof evidence>;

export function relationships(rule: Constraint) {
	const filters = rule.type === "access-through" ? ["IMPORTS" as const] : rule.relationships ?? defaultRelationships;
	const kinds = new Set(filters.map((f) => typeof f === "string" ? f : f.kind));
	function matches(kind: Occurrence["kind"], form?: string) {
		if (!kinds.has(kind)) return false;
		if (kind !== "IMPORTS") return true;
		return filters.some((f) => typeof f === "string" ? f === kind :
			f.kind === "IMPORTS" && (!f.importKind || alternatives(f.importKind).some((k) => k === form)));
	}
	return { kinds, matches };
}
