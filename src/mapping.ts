import { isAbsolute } from "node:path";
import { normal, type Policy } from "./policy.ts";
import type { Diagnostic, FileRecord, Graph, InventoryGaps, MappingResult } from "./model.ts";
import { included, rebase } from "./mapping/paths.ts";
import { contentGaps } from "./mapping/content.ts";
import { classify, inventory, possibleBinding, scopeOf, summarise } from "./mapping/inventory.ts";
import { select } from "./mapping/selectors.ts";

export { normal };
export { mapProjects } from "./mapping/projects.ts";
export { rebase, included } from "./mapping/paths.ts";
export { evaluate, agreement } from "./mapping/selectors.ts";

export type Bindings = MappingResult & {
	bySource: ReadonlyMap<string, FileRecord>;
	gaps: InventoryGaps;
	content: ReturnType<typeof contentGaps>;
};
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
	const { summary, members } = summarise(p, files);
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
