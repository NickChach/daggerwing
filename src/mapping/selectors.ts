import { alternatives, canReceive, declaration, type Selector, type Policy } from "../policy.ts";
import { declarations, type Classification, type Diagnostic, type FileBinding, type FileRecord, type Graph, type Kind, type Ownership } from "../model.ts";
import type { contentGaps } from "./content.ts";
import { matches, rebase } from "./paths.ts";

export function agreement(binding: Ownership | Classification, ids: string[]): boolean | undefined {
	if (binding.state === "absent") return false;
	if (!binding.candidates.length) return undefined;
	const answers = new Set(binding.candidates.map((c) => ids.includes(c)));
	return answers.size === 1 ? answers.has(true) : undefined;
}

type Element = { unverified?: boolean; kind: Kind; name?: string; record?: FileBinding; path?: string };
export function evaluate(s: Selector, e: Element): boolean | undefined {
	if ("all" in s) return true;
	const { kind, name, record, path } = e;
	if (s.kind && !alternatives(s.kind).includes(kind)) return false;
	if (s.file && (!path || !matches(path, alternatives(s.file)))) return false;
	if (s.name && (!declaration(kind) || !alternatives(s.name).includes(name!))) return false;
	if (s.package && (kind !== "package" || !alternatives(s.package).includes(name!))) return false;
	if (!s.component && !s.classification) return true;
	if (!record?.ownership) return false;
	const tests = [];
	if (s.component) {
		// A missing path can only supply components whose patterns include it.
		// An inventoried unassigned file instead has unknown ownership.
		if (record.possibleOnly && !record.ownership.candidates.length) return false;
		tests.push(agreement(record.ownership, alternatives(s.component)));
	}
	for (const [dimension, ids] of Object.entries(s.classification ?? {})) {
		tests.push(agreement(record.classifications[dimension], alternatives(ids)));
	}
	return tests.includes(false) ? false : tests.includes(undefined) ? undefined : true;
}

// Unknown declaration names cannot exclude a match. Keep the known file predicates.
function couldHide(selector: Selector, path: string, record: FileBinding | undefined, callable: boolean) {
	if ("all" in selector) return true;
	const { name, ...filters } = selector;
	return declarations.some(kind => (!callable || canReceive(kind, "CALLS")) &&
		evaluate(filters, { kind, path, record }) !== false);
}

export function select(
	p: Policy, root: string, g: Graph, files: Map<string, FileRecord>,
	content: ReturnType<typeof contentGaps>, diagnostics: Diagnostic[],
) {
	function incomplete(selector: Selector, side: "from" | "to") {
		if (content.unbounded && ("all" in selector || (!selector.package &&
			(!selector.kind || alternatives(selector.kind).some(kind => declaration(kind) || (content.inventoryUnbounded && kind === "file")))))) return true;
		for (const { path, record } of content.missing) {
			if (side === "from" && !record) continue;
			if (evaluate(selector, { kind: "file", path, record }) !== false ||
				couldHide(selector, path, record, false)) return true;
		}
		for (const record of content.files) {
			if (side === "from" && !record.ownership) continue;
			if (couldHide(selector, record.file, record, false)) return true;
		}
		if (side === "to") {
			for (const { path, record } of content.localTargets.values()) {
				if (couldHide(selector, path, record, true)) return true;
			}
		}
		return false;
	}

	// Only a guessed path may exist for a relative import. An independent
	// resolution or inventory entry establishes the element even if another
	// import of the same path fell back.
	const guessed = new Set<string>(),
		resolved = new Set<string>();
	for (const edge of g.edges) {
		for (const site of edge.evidence) {
			if (site.import?.resolution === "relative-path") guessed.add(edge.to);
			else resolved.add(edge.to);
		}
	}
	const elements: Element[] = Array.from(files.values(), (record) => ({ kind: "file", record, path: record.file }));
	for (const n of g.nodes) {
		const record = n.file ? files.get(n.file) : undefined;
		if (n.kind === "file" && record) continue;
		elements.push({
			kind: n.kind,
			unverified: n.kind === "file" && guessed.has(n.id) && !resolved.has(n.id),
			name: n.name,
			record,
			path: record?.file ?? (n.file ? rebase(root, g.configPath, n.file) : undefined),
		});
	}
	const selections = [];
	for (const [i, c] of p.constraints.entries()) {
		if (c.type === "acyclic") continue;
		for (const [side, s] of [
			["from", c.from],
			["to", "to" in c ? c.to : undefined],
		] as const) {
			if (!s) continue;
			let matches = 0,
				uncertain = 0;
			for (const e of elements) {
				if (side === "from" && !e.record?.ownership) continue;
				const result = evaluate(s, e);
				if (result === undefined || (result && e.unverified)) uncertain++;
				else if (result) matches++;
			}
			selections.push({ constraint: c.id, side, matches, uncertain });
			if (!matches && !uncertain && !incomplete(s, side))
				diagnostics.push({
					stage: "binding",
					code: "EMPTY_SELECTION",
					severity: "info",
					constraint: c.id,
					path: "/constraints/" + i + "/" + side,
					message: "No elements match this selector.",
				});
		}
	}
	return selections;
}
