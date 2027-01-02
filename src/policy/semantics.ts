import { alternatives, type Selector, type Policy, type Constraint } from "./schema.ts";
import { compare, declarations, ordered, type Diagnostic, type Kind, type Relationship } from "../model.ts";

export const defaultRelationships = [
	"IMPORTS",
	"CALLS",
	"TYPE_DEPENDS_ON",
	"EXTENDS",
	"IMPLEMENTS",
	"READS",
	"WRITES",
	"REFERENCES",
	"RENDERS",
] as const satisfies readonly Relationship[];

const declared = new Set<Kind>(declarations);
export function declaration(kind: Kind) {
	return declared.has(kind);
}
const local: Kind[] = ["file", ...declarations, "ipc-handler"];
const callable: Kind[] = ["function", "method", "class", "variable", "property"];
const runtime = local.filter((kind) => kind !== "interface" && kind !== "type-alias");
// Each row describes direct edges. Combining rows would allow, for example,
// a function to reach an IPC callback without going through a handler.
type EndpointGroup = [sources: Kind[], targets: Kind[]];
const endpoints: Record<Relationship, EndpointGroup[]> = {
	IMPORTS: [[["file"], ["file", "package"]]],
	CALLS: [[runtime, callable]],
	TESTS: [[["file"], callable]],
	IMPLEMENTS: [[["class"], ["class", "interface", "type-alias"]]],
	EXTENDS: [
		[["class"], ["class"]],
		[["interface"], ["class", "interface", "type-alias"]],
	],
	TYPE_DEPENDS_ON: [[local, [...declarations]]],
	REFERENCES: [[runtime, ["function", "method"]]],
	READS: [[runtime, ["variable", "property", "class", "enum", "enum-member"]]],
	WRITES: [[runtime, ["variable", "property"]]],
	RENDERS: [[["file", "function", "class", "variable", "ipc-handler"], ["function", "class", "variable"]]],
	IPC: [
		[runtime, ["ipc-channel", "ipc-bridge", "ipc-handler"]],
		[["ipc-handler"], callable],
	],
};
export function canOriginate(kind: Kind, relationship: Relationship) {
	return endpoints[relationship].some(([sources]) => sources.includes(kind));
}
export function canReceive(kind: Kind, relationship: Relationship) {
	return endpoints[relationship].some(([, targets]) => targets.includes(kind));
}
function possible(selector: Selector, k: Kind) {
	if ("all" in selector) return true;
	if (selector.kind && !alternatives(selector.kind).includes(k)) return false;
	if ((selector.package && k !== "package") || (selector.name && !declaration(k))) return false;
	return !(selector.component || selector.file || selector.classification) || local.includes(k);
}
function compatibleOwners(from: Selector, to: Selector, scope: string) {
	if ("all" in from || "all" in to || !from.component || !to.component) return true;
	const targets = alternatives(to.component);
	return alternatives(from.component).some((a) => targets.some((b) => (scope === "internal" ? a === b : a !== b)));
}
function checkPairs(
	c: Exclude<Constraint, { type: "acyclic" }>,
	path: string,
	diagnostics: Diagnostic[],
	componentCount: number,
) {
	const base = { stage: "semantics", path, constraint: c.id } as const;
	let reachable = false;
	const warnings: Relationship[] = [];
	if (c.type === "access-through") reachable = possible(c.from, "file");
	else if (c.scope !== "cross-component" || componentCount > 1) {
		const scope = c.scope ?? "all";
		const owned = scope === "internal" || scope === "cross-component";
		const ownersMatch = !owned || compatibleOwners(c.from, c.to, scope);
		const kinds = new Set((c.relationships ?? defaultRelationships).map((r) => (typeof r === "string" ? r : r.kind)));
		for (const kind of kinds) {
			const candidates = endpoints[kind]
				.filter(([sources]) => sources.some((k) => possible(c.from, k)))
				.flatMap(([, targets]) => targets)
				.filter((k) => (scope === "external" ? k === "package" : !owned || local.includes(k)));
			if (!candidates.length) continue;
			if (ownersMatch && candidates.some((k) => possible(c.to, k))) reachable = true;
			else if (c.type === "allow-only") warnings.push(kind);
		}
	}
	if (!reachable)
		diagnostics.push({
			...base,
			code: "IMPOSSIBLE_ENDPOINTS",
			severity: "error",
			message: "No selected relationship can connect these endpoints.",
		});
	else
		for (const kind of warnings)
			diagnostics.push({
				...base,
				code: "UNREACHABLE_RELATIONSHIP_TARGET",
				severity: "warning",
				message: kind + " cannot reach an allowed target.",
			});
}
export function normal(path: string) {
	return path.replace(/^\.\//, "");
}

function selectProjects(p: Policy, diagnostics: Diagnostic[]) {
	if (!p.projects) {
		const project = normal(p.project ?? "tsconfig.json");
		return { reportVersion: 1, projects: [{ project, pointer: p.project ? "/project" : null }] } as const;
	}

	const first = new Map<string, string>();
	const projects = p.projects.map((path, index) => {
		const project = normal(path);
		const pointer = "/projects/" + index;
		const earlier = first.get(project);
		if (earlier) {
			diagnostics.push({
				stage: "semantics",
				severity: "error",
				code: "DUPLICATE_PROJECT",
				path: pointer,
				message: "Configuration already selected at " + earlier + ".",
			});
		} else first.set(project, pointer);
		return { project, pointer };
	});
	projects.sort((a, b) => compare(a.project, b.project));
	return { reportVersion: 2, projects } as const;
}

export function semantics(p: Policy, diagnostics: Diagnostic[]) {
	function reference(map: object | undefined, ids: string | string[] | undefined, path: string, constraint?: string) {
		if (ids === undefined) return;
		alternatives(ids).forEach((id, i) => {
			if (!map || !Object.hasOwn(map, id))
				diagnostics.push({
					stage: "semantics",
					severity: "error",
					code: "UNKNOWN_REFERENCE",
					message: "Unknown identifier " + id + ".",
					path: path + (Array.isArray(ids) ? "/" + i : ""),
					constraint,
				});
		});
	}
	for (const [id, d] of ordered(p.classifications))
		reference(p.components, d.requiredFor?.component, "/classifications/" + id + "/requiredFor/component");
	for (const [id, api] of ordered(p.interfaces))
		reference(p.components, api.component, "/interfaces/" + id + "/component");
	const componentCount = Object.keys(p.components).length;
	const seen = new Set<string>();
	p.constraints.forEach((c, i) => {
		const path = "/constraints/" + i;
		if (seen.has(c.id))
			diagnostics.push({
				stage: "semantics",
				severity: "error",
				code: "DUPLICATE_ID",
				message: "Repeated constraint ID.",
				constraint: c.id,
				path: path + "/id",
			});
		seen.add(c.id);
		if (c.type === "acyclic") {
			reference(p.components, c.components, path + "/components", c.id);
			return;
		}
		if (c.type === "access-through") reference(p.interfaces, c.interface, path + "/interface", c.id);
		for (const [side, s] of [
			["from", c.from],
			["to", "to" in c ? c.to : undefined],
		] as const) {
			if (!s || "all" in s) continue;
			const prefix = path + "/" + side;
			reference(p.components, s.component, prefix + "/component", c.id);
			for (const [key, values] of ordered(s.classification)) {
				const location = prefix + "/classification/" + key;
				if (!Object.hasOwn(p.classifications ?? {}, key)) reference(p.classifications, key, location, c.id);
				else reference(p.classifications![key].values, values, location, c.id);
			}
		}
		checkPairs(c, path, diagnostics, componentCount);
	});
	return selectProjects(p, diagnostics);
}
