import { isAbsolute } from "node:path";
import {
	compare, type Analysis, type ArchitecturalFile, type Destination, type Diagnostic, type FileRecord,
	type Graph, type ProjectBindings, type SharedMapping,
} from "../model.ts";
import type { Policy } from "../policy.ts";
import { assign, classify, collision, scopeOf, sources, summarise } from "./inventory.ts";
import { rebase } from "./paths.ts";

type Gaps = { unbounded: string[]; missing: Map<string, string[]> };

function destinations(
	root: string, policy: Policy, graph: Graph, local: Map<string, FileRecord>,
	inventory: Map<string, ArchitecturalFile>, gaps: Gaps,
): ProjectBindings["destination"] {
	const nodes = new Map(graph.nodes.map(node => [node.id, node]));
	return (id, site): Destination | undefined => {
		const node = nodes.get(id);
		if (!node?.file || node.kind === "package" || site.import?.resolution === "relative-path") return;

		// A foreign membership can establish policy facts, never a local source.
		const own = local.get(node.file);
		const file = own?.file ?? rebase(root, graph.configPath, node.file);
		const record = own ?? inventory.get(file);
		if (record?.scope === "governed") {
			return {
				file, state: "governed", ownership: record.ownership,
				classifications: record.classifications, gapProjects: [],
			};
		}
		const gapProjects = !record && scopeOf(file, policy.scope) === "governed"
			? [...new Set([...gaps.unbounded, ...(gaps.missing.get(file) ?? [])])].sort(compare) : [];
		return {
			file, state: gapProjects.length ? "undetermined" : "outside-governance",
			ownership: null, classifications: {}, gapProjects,
		};
	};
}

export function mapProjects(policy: Policy, root: string, analysis: Analysis): SharedMapping | undefined {
	if (!isAbsolute(root)) throw new Error("The architectural root must be absolute.");
	const diagnostics: Diagnostic[] = [];
	const inventory = new Map<string, ArchitecturalFile>();
	const gaps: Gaps = { unbounded: [], missing: new Map() };
	const contexts = [];
	let sourceMemberships = 0;
	for (const outcome of analysis.projects) {
		const { project, graph } = outcome;
		if (!graph) {
			gaps.unbounded.push(project);
			continue;
		}
		if (outcome.gaps.unbounded) gaps.unbounded.push(project);
		for (const path of outcome.gaps.missing) {
			const projects = gaps.missing.get(path);
			if (projects) projects.push(project);
			else gaps.missing.set(path, [project]);
		}
		const { paths, declarations } = sources(root, graph);
		contexts.push({ project, graph, gaps: outcome.gaps, paths, declarations });
		sourceMemberships += paths.size;
		for (const [file, ids] of paths) {
			let record = inventory.get(file);
			if (!record) {
				record = {
					file, scope: scopeOf(file, policy.scope), projects: [],
					ownership: null, policyOwnership: null, classifications: Object.create(null),
				};
				inventory.set(file, record);
			}
			record.projects.push({ project, identity: ids.length > 1 ? "collision" : "unique", sourceIds: ids.sort(compare) });
		}
	}
	if (!contexts.length) return;

	const files = [...inventory.values()].sort((a, b) => compare(a.file, b.file));
	assign(policy, files, diagnostics);
	const classifications = classify(policy, files, diagnostics);
	let sharedFiles = 0;
	for (const record of files) {
		if (record.projects.length > 1) sharedFiles++;
		record.policyOwnership = record.ownership;
		for (const membership of record.projects) {
			if (membership.identity !== "collision") continue;
			collision(record.file, diagnostics, membership.project);
			if (record.scope === "governed") record.ownership = { state: "collision", candidates: [] };
		}
	}

	const projects = new Map<string, ProjectBindings>();
	for (const context of contexts) {
		const bySource = new Map<string, FileRecord>();
		const members = new Map(Object.keys(policy.components).map(id => [id, [] as string[]]));
		for (const [file, ids] of context.paths) {
			const record = inventory.get(file)!;
			// A collision elsewhere cannot erase the clean membership's own evidence.
			const ownership = ids.length === 1 ? record.policyOwnership : record.ownership;
			if (ownership?.state === "assigned") members.get(ownership.candidates[0])!.push(file);
			for (const id of ids) bySource.set(id, {
				file, sourceId: id, scope: record.scope, classifications: record.classifications,
				ownership: ownership?.state === "collision" ? { ...ownership } : ownership,
				declarations: context.declarations.get(id)!.sort(compare),
			});
		}
		projects.set(context.project, {
			bySource, members, gaps: context.gaps,
			destination: destinations(root, policy, context.graph, bySource, inventory, gaps),
		});
	}

	const { summary, members } = summarise(policy, files);
	return {
		files, projects, members, classifications, diagnostics,
		summary: {
			...summary, sourceMemberships, sharedFiles,
			coverage: gaps.unbounded.length || gaps.missing.size ? "partial" : "complete",
		},
	};
}
