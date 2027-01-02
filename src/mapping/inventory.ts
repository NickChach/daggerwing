import { alternatives, declaration, type Policy } from "../policy.ts";
import type { Classification, Diagnostic, FileBinding, FileRecord, Graph, Ownership } from "../model.ts";
import { included, matches, rebase } from "./paths.ts";
import { agreement } from "./selectors.ts";

export function scopeOf(file: string, scope: Policy["scope"]): FileRecord["scope"] {
	if (file === ".." || file.startsWith("../")) return "outside-root";
	if (matches(file, scope?.exclude)) return "excluded";
	if (scope?.include && !matches(file, scope.include)) return "not-included";
	return "governed";
}
function ownerOf(file: string, components: [string, Policy["components"][string]][]): Ownership {
	const candidates = components.filter(([, rule]) => included(file, rule)).map(([id]) => id);
	return { state: candidates.length === 1 ? "assigned" : candidates.length ? "ambiguous" : "unassigned", candidates };
}

// Keep the analyser's exact source IDs until after grouping by architectural path.
export function sources(root: string, graph: Graph) {
	const paths = new Map<string, string[]>();
	const declarations = new Map<string, string[]>();
	for (const id of graph.sourceFiles) {
		if (declarations.has(id)) continue;
		declarations.set(id, []);
		const file = rebase(root, graph.configPath, id);
		const ids = paths.get(file);
		if (ids) ids.push(id);
		else paths.set(file, [id]);
	}
	for (const node of graph.nodes)
		if (node.file && declaration(node.kind)) declarations.get(node.file)?.push(node.id);
	return { paths, declarations };
}

export function collision(file: string, issues: Diagnostic[], project?: string) {
	issues.push({
		stage: "binding", code: "PATH_COLLISION", severity: "error", file, ...(project && { project }),
		message: "Distinct source identities share this path.",
	});
}

export function assign(p: Policy, files: Iterable<FileBinding & { file: string; scope: FileRecord["scope"] }>, issues: Diagnostic[]) {
	const components = Object.entries(p.components);
	for (const record of files) {
		if (record.scope !== "governed" || record.ownership?.state === "collision") continue;
		const { file } = record;
		record.ownership = ownerOf(file, components);
		const { state, candidates } = record.ownership;
		if (state === "ambiguous")
			issues.push({
				stage: "binding",
				code: "AMBIGUOUS_OWNER",
				severity: "error",
				file,
				candidates,
				message: "Multiple components match this file.",
			});
		const severity = p.scope?.unassigned ?? "warning";
		if (state === "unassigned" && severity !== "ignore")
			issues.push({
				stage: "binding",
				code: "UNASSIGNED_FILE",
				severity,
				file,
				message: "No component matches this file.",
			});
	}
}

export function inventory(p: Policy, root: string, g: Graph, issues: Diagnostic[]) {
	const { paths, declarations } = sources(root, g);
	const bySource = new Map<string, FileRecord>();
	for (const [file, ids] of paths) {
		const scope = scopeOf(file, p.scope);
		const disputed = ids.length > 1;
		if (disputed) collision(file, issues);
		for (const id of ids) bySource.set(id, {
			file, scope, ownership: disputed && scope === "governed" ? { state: "collision", candidates: [] } : null,
			classifications: Object.create(null), declarations: declarations.get(id)!,
			...(disputed && { sourceId: id }),
		});
	}
	assign(p, bySource.values(), issues);
	return bySource;
}

type Dimension = NonNullable<Policy["classifications"]>[string];

function classifier(d: Dimension) {
	const values = Object.entries(d.values);
	return (file: string, ownership: Ownership): Classification => {
		const candidates = values.filter(([, v]) => included(file, v)).map(([key]) => key);
		const required = d.requiredFor;
		let state: Classification["state"];
		if (candidates.length) state = candidates.length === 1 ? "assigned" : "ambiguous";
		else if (!required || matches(file, required.exclude)) state = "absent";
		else {
			const applies = required.component ? agreement(ownership, alternatives(required.component)) : true;
			state = applies === undefined ? "undetermined" : applies ? "missing" : "absent";
		}
		return { state, candidates };
	};
}

// Evaluate policy predicates conditionally on a missing file being present.
// No binding is published for the path.
export function possibleBinding(p: Policy, file: string) {
	if (scopeOf(file, p.scope) !== "governed") return undefined;
	const ownership = ownerOf(file, Object.entries(p.components));
	const classifications = Object.fromEntries(Object.entries(p.classifications ?? {}).map(([id, dimension]) =>
		[id, classifier(dimension)(file, ownership)]));
	return { ownership, classifications, possibleOnly: true as const };
}

export function classify(p: Policy, files: (FileBinding & { file: string })[], issues: Diagnostic[]) {
	return Object.entries(p.classifications ?? {}).map(([id, d]) => {
		const counts = { id, assigned: 0, absent: 0, missing: 0, ambiguous: 0, undetermined: 0 };
		const classifyFile = classifier(d);
		for (const { file, ownership, classifications } of files) {
			if (!ownership) continue;
			const { state, candidates } = classifyFile(file, ownership);
			classifications[id] = { state, candidates };
			counts[state]++;
			const base = { stage: "binding", file, dimension: id, path: "/classifications/" + id } as const;
			if (state === "ambiguous")
				issues.push({
					...base,
					code: "CLASSIFICATION_CONFLICT",
					severity: "error",
					candidates,
					message: "Multiple classification values match.",
				});
			if (state === "missing")
				issues.push({
					...base,
					code: "REQUIRED_VALUE_MISSING",
					severity: "error",
					message: "Required classification has no matching value.",
				});
			if (state === "undetermined")
				issues.push({
					...base,
					code: "UNCERTAIN_COVERAGE",
					severity: "warning",
					coverageGap: true,
					message: "Ownership is needed to decide classification coverage.",
				});
		}
		return counts;
	});
}

export function summarise(p: Policy, files: (FileBinding & { file: string })[]) {
	const summary = {
		sourceFiles: files.length,
		governedFiles: 0,
		assignedFiles: 0,
		unassignedFiles: 0,
		ambiguousFiles: 0,
		collisionFiles: 0,
	};
	const members = new Map(Object.entries(p.components).map(([id]) => [id, [] as string[]]));
	for (const f of files) {
		if (!f.ownership) continue;
		summary.governedFiles++;
		summary[`${f.ownership.state}Files`]++;
		if (f.ownership.state === "assigned") members.get(f.ownership.candidates[0])!.push(f.file);
	}
	return { summary, members };
}
