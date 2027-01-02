import { isAbsolute } from "node:path";
import { alternatives, declaration, normal, type Policy } from "./policy.ts";
import type { Classification, Diagnostic, FileRecord, Graph, MappingResult, Ownership } from "./model.ts";
import { included, matches, rebase } from "./mapping/paths.ts";
import { contentGaps } from "./mapping/content.ts";
import { agreement, select } from "./mapping/selectors.ts";

export { normal };
export { rebase, included } from "./mapping/paths.ts";
export { evaluate, agreement } from "./mapping/selectors.ts";

function scopeOf(file: string, scope: Policy["scope"]): FileRecord["scope"] {
	if (file === ".." || file.startsWith("../")) return "outside-root";
	if (matches(file, scope?.exclude)) return "excluded";
	if (scope?.include && !matches(file, scope.include)) return "not-included";
	return "governed";
}
function ownerOf(file: string, components: [string, Policy["components"][string]][]): Ownership {
	const candidates = components.filter(([, rule]) => included(file, rule)).map(([id]) => id);
	return { state: candidates.length === 1 ? "assigned" : candidates.length ? "ambiguous" : "unassigned", candidates };
}

function inventory(p: Policy, root: string, g: Graph, issues: Diagnostic[]) {
	const bySource = new Map<string, FileRecord>();
	const counts = new Map<string, number>();
	for (const id of new Set(g.sourceFiles)) {
		const file = rebase(root, g.configPath, id);
		counts.set(file, (counts.get(file) ?? 0) + 1);
		bySource.set(id, {
			file,
			scope: scopeOf(file, p.scope),
			ownership: null,
			classifications: Object.create(null),
			declarations: [],
		});
	}
	for (const n of g.nodes) if (n.file && declaration(n.kind)) bySource.get(n.file)?.declarations.push(n.id);
	const components = Object.entries(p.components);
	const collisions = new Set<string>();
	for (const [id, f] of bySource) {
		const { file } = f;
		if (counts.get(file)! > 1) {
			f.sourceId = id;
			if (!collisions.has(file))
				issues.push({
					stage: "binding",
					code: "PATH_COLLISION",
					severity: "error",
					file,
					message: "Distinct source identities share this path.",
				});
			collisions.add(file);
			if (f.scope === "governed") f.ownership = { state: "collision", candidates: [] };
			continue;
		}
		if (f.scope !== "governed") continue;
		f.ownership = ownerOf(file, components);
		const { state, candidates } = f.ownership;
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
function possibleBinding(p: Policy, file: string) {
	if (scopeOf(file, p.scope) !== "governed") return undefined;
	const ownership = ownerOf(file, Object.entries(p.components));
	const classifications = Object.fromEntries(Object.entries(p.classifications ?? {}).map(([id, dimension]) =>
		[id, classifier(dimension)(file, ownership)]));
	return { ownership, classifications, possibleOnly: true as const };
}

function classify(p: Policy, files: FileRecord[], issues: Diagnostic[]) {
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

export type Bindings = MappingResult & {
	bySource: ReadonlyMap<string, FileRecord>;
	gaps: InventoryGaps;
	content: ReturnType<typeof contentGaps>;
};
type InventoryGaps = { unbounded: boolean; missing: Set<string> };
function interfaces(p: Policy, files: FileRecord[], gaps: InventoryGaps, issues: Diagnostic[]) {
	const paths = new Map(files.map((f) => [f.file, f]));
	return Object.entries(p.interfaces ?? {}).map(([id, api]) => {
		const { component } = api;
		const implemented = files.some(
			(f) => f.ownership?.state === "assigned" && f.ownership.candidates.includes(component),
		);
		const disputed =
			[...gaps.missing].some((path) => included(path, p.components[component])) ||
			files.some(
				(f) =>
					(f.ownership?.state === "ambiguous" && f.ownership.candidates.includes(component)) ||
					(f.ownership?.state === "collision" && included(f.file, p.components[component])),
			);
		const entries = new Map<string, number>();
		api.entryPoints.forEach((s, i) => {
			if (!entries.has(normal(s))) entries.set(normal(s), i);
		});
		const entryPoints = [...entries.keys()].map((file) => {
			const record = paths.get(file);
			const owner = record?.ownership;
			const state = record
				? owner?.state === "assigned" && owner.candidates[0] === component
					? "bound"
					: "invalid"
				: gaps.unbounded || gaps.missing.has(file) || (!implemented && disputed)
					? "undetermined"
					: implemented
						? "missing"
						: "planned";
			const base = {
				stage: "binding",
				interface: id,
				file,
				path: "/interfaces/" + id + "/entryPoints/" + entries.get(file),
			} as const;
			if (state === "invalid")
				issues.push({
					...base,
					severity: "error",
					code: "INVALID_ENTRY_POINT",
					message: "Entry point must be governed and uniquely owned by " + component + ".",
				});
			if (state === "planned")
				issues.push({
					...base,
					severity: "info",
					code: "PLANNED_ENTRY_POINT",
					message: "The component has no implementation yet.",
				});
			if (state === "missing")
				issues.push({
					...base,
					severity: "error",
					code: "MISSING_ENTRY_POINT",
					message: "The implemented component has no such entry point.",
				});
			if (state === "undetermined")
				issues.push({
					...base,
					severity: "warning",
					code: "UNCERTAIN_COVERAGE",
					coverageGap: true,
					message: "Entry point readiness cannot be determined.",
				});
			return { file, state } as const;
		});
		return { id, component, entryPoints };
	});
}
const inventoryGaps = new Set(["TS6053", "TS18003", "TS5083", "TS5012", "SOLUTION_CONFIG"]);
export function analysisDiagnostics(p: Policy, root: string, g: Graph, issues: Diagnostic[]): InventoryGaps {
	const gaps: InventoryGaps = { unbounded: false, missing: new Set() };
	for (const origin of g.diagnostics ?? []) {
		const file = origin.file ? rebase(root, g.configPath, origin.file) : undefined;
		let gap = inventoryGaps.has(origin.code);
		if (gap) {
			// A triple-slash reference is relative to the referring source.
			// Metalmark supplies the missing name in TS6053's first line.
			const target =
				origin.code === "TS6053" ? /^File '(.+)' not found\.(?:\r?\n|$)/.exec(origin.message)?.[1] : undefined;
			if (target) {
				const missing = rebase(root, file ?? g.configPath, target);
				gap = scopeOf(missing, p.scope) === "governed";
				if (gap) gaps.missing.add(missing);
			} else gaps.unbounded = true;
		}
		issues.push({
			code: "ANALYSER_DIAGNOSTIC",
			stage: "analysis",
			severity: origin.severity,
			message: origin.code === "SOLUTION_CONFIG"
				? "Select the referenced implementation configurations explicitly in the policy."
				: origin.message,
			file,
			line: origin.line,
			column: origin.column,
			origin,
			...(gap ? { coverageGap: true } : {}),
		});
	}
	return gaps;
}

export function inspect(
	p: Policy,
	root: string,
	project: string,
	g: Graph,
	issues: Diagnostic[],
): Bindings {
	if (!isAbsolute(root)) throw new Error("The architectural root must be absolute.");
	const gaps = analysisDiagnostics(p, root, g, issues);
	if (gaps.unbounded || gaps.missing.size)
		issues.push({
			stage: "binding",
			code: "UNCERTAIN_COVERAGE",
			severity: "warning",
			message: "Source inventory may be incomplete.",
			coverageGap: true,
		});
	const bySource = inventory(p, root, g, issues);
	const files = [...bySource.values()];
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
	if (!summary.governedFiles)
		issues.push({
			stage: "binding",
			code: "EMPTY_SCOPE",
			severity: "warning",
			coverageGap: true,
			message: "No source files are governed.",
		});
	for (const [id, files] of members) {
		if (!files.length)
			issues.push({
				stage: "binding",
				code: "EMPTY_COMPONENT",
				severity: "info",
				message: "No files assigned to " + id + ".",
				path: "/components/" + id,
			});
	}
	const classifications = classify(p, files, issues);
	const content = contentGaps(root, g, bySource, gaps, file => possibleBinding(p, file));
	return {
		project,
		bySource,
		content,
		gaps,
		summary,
		files,
		members,
		classifications,
		interfaces: interfaces(p, files, gaps, issues),
		selections: select(p, root, g, bySource, content, issues),
	};
}
