import { rebase, type Bindings } from "../mapping.ts";
import { callKey, compare, type CallSignature, type Endpoint, type Graph, type Location, type Occurrence, type Unresolved } from "../model.ts";
import { alternatives, defaultRelationships, type Constraint } from "../policy.ts";

function byLocation(a: Location, b: Location) {
	return compare(a.file, b.file) || a.line - b.line || a.column - b.column;
}

function byOccurrence(a: Occurrence, b: Occurrence) {
	return byLocation(a.site, b.site) || compare(a.kind, b.kind) || compare(a.source.id, b.source.id) ||
		compare(a.target.id, b.target.id) || compare(JSON.stringify(a.site.import ?? null), JSON.stringify(b.site.import ?? null));
}

function identity(site: Unresolved) {
	const key = [site.file, site.line, site.column, site.kind];
	return JSON.stringify(site.kind === "IMPORTS"
		? [...key, site.importKind, site.specifier]
		: [...key, site.endLine, site.endColumn, site.from]);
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
	const occurrences: Occurrence[] = [];
	const implementations = new Map((graph.callImplementations ?? []).map((group) => [callKey(group), group]));
	const unresolvedSites = new Map<string, Unresolved>();
	for (const item of graph.unresolved ?? []) {
		const site: Unresolved = { ...item, file: path(item.file) };
		if (site.kind === "CALLS") {
			if (!mayHideLocalCall(site)) continue;
			// Metalmark may supply a file caller for top-level implementation
			// groups where the unresolved site has no enclosing declaration.
			const raw = { ...site, file: item.file };
			const group = implementations.get(callKey(raw)) ?? (!raw.from
				? implementations.get(callKey({ ...raw, from: files.get(item.file)?.id })) : undefined);
			if (group) {
				const { basis, resolution, exhaustive, limitations } = group;
				const candidates = group.candidates.map((c) => ({ ...c, file: path(c.file) }))
					.sort((a, b) => byLocation(a, b) || compare(a.id, b.id));
				site.implementation = { basis, resolution, exhaustive, candidates, limitations: limitations?.toSorted(compare) };
			}
			if (site.evidence) {
				const { declaration, signature: declared, signatureCandidates } = site.evidence;
				site.evidence = {
					...site.evidence,
					declaration: declaration && { ...declaration, file: path(declaration.file) },
					signature: declared && signature(declared),
					signatureCandidates: signatureCandidates?.map(signature),
				};
			}
		}
		unresolvedSites.set(identity(site), site);
	}
	for (const edge of graph.edges) {
		const source = nodes.get(edge.from)!;
		if (!source.record?.ownership) continue;
		const target = nodes.get(edge.to)!;
		for (const e of edge.evidence) {
			const site = { ...e, file: path(e.file) };
			// A guessed relative path and its unresolved record describe the same site.
			if (site.import?.resolution === "relative-path") {
				const fallback: Unresolved = {
					file: site.file, line: site.line, column: site.column, kind: "IMPORTS",
					importKind: site.import.kind, specifier: site.import.specifier, reason: "relative-path",
				};
				const key = identity(fallback);
				if (!unresolvedSites.has(key)) unresolvedSites.set(key, fallback);
			} else occurrences.push({ source, target, kind: edge.kind, site });
		}
	}
	occurrences.sort(byOccurrence);
	const byFile = new Map(Array.from(files.values(), (file) => [file.path, file]));
	const unresolved = [];
	for (const site of Array.from(unresolvedSites.values()).sort((a, b) => byLocation(a, b) || compare(identity(a), identity(b)))) {
		const file = byFile.get(site.file);
		if (!file?.record?.ownership) continue;
		const declaration = site.kind === "CALLS" && site.from ? nodes.get(site.from) : undefined;
		const targetFile = site.kind === "CALLS" && site.destination === "project-local" && site.evidence?.declaration
			? byFile.get(site.evidence.declaration.file) : undefined;
		const candidates = site.kind === "CALLS" && site.implementation?.exhaustive
			? site.implementation.candidates.map((c) => nodes.get(c.id)!) : undefined;
		unresolved.push({ site, source: declaration?.record === file.record ? declaration : file, targetFile, candidates });
	}
	const gaps = { unbounded: bindings.gaps.unbounded, missing: new Set(bindings.gaps.missing) };
	for (const diagnostic of graph.diagnostics ?? []) {
		if (!mapperFailures.has(diagnostic.code)) continue;
		const file = diagnostic.file && byFile.get(path(diagnostic.file));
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
