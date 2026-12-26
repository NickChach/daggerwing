import {
	alternatives,
	defaults,
	declarations,
	type Relationship,
	type Kind,
	type Selector,
	type Policy,
	type Constraint,
} from "./schema.ts";
import { ordered, type Diagnostic } from "./report.ts";

const declared = new Set<Kind>(declarations);
export function declaration(kind: Kind) {
	return declared.has(kind);
}
const local: Kind[] = ["file", ...declarations, "ipc-handler"];
const callable: Kind[] = ["function", "method", "class", "variable", "property"];
// Retain combinations that require type information to decide.
const endpoints: Record<Relationship, [Kind[], Kind[]]> = {
	IMPORTS: [["file"], ["file", "package"]],
	CALLS: [local.filter((kind) => kind !== "interface" && kind !== "type-alias"), callable],
	TESTS: [["file"], callable],
	IMPLEMENTS: [["class"], ["class", "interface", "type-alias"]],
	EXTENDS: [
		["class", "interface"],
		["class", "interface", "type-alias"],
	],
	TYPE_DEPENDS_ON: [local, [...declarations]],
	REFERENCES: [local, ["function", "method"]],
	READS: [local, ["variable", "property", "class", "enum", "enum-member"]],
	WRITES: [local, ["variable", "property"]],
	RENDERS: [local, callable],
	IPC: [local, ["ipc-channel", "ipc-bridge", "ipc-handler", ...callable]],
};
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
function checkPairs(c: Exclude<Constraint, { type: "acyclic" }>, path: string, diagnostics: Diagnostic[]) {
	const base = { stage: "semantics", path, constraint: c.id } as const;
	let reachable = false;
	const warnings: Relationship[] = [];
	if (c.type === "access-through") reachable = possible(c.from, "file");
	else {
		const kinds = new Set((c.relationships ?? defaults).map((r) => (typeof r === "string" ? r : r.kind)));
		for (const kind of kinds) {
			const [sources, targets] = endpoints[kind];
			if (!sources.some((k) => possible(c.from, k))) continue;
			const owned = c.scope === "internal" || c.scope === "cross-component";
			const candidates = targets.filter((k) =>
				c.scope === "external" ? k === "package" : !owned || local.includes(k),
			);
			if (!candidates.length) continue;
			// Only interfaces can extend an interface or a type alias.
			const sourceIsClassOnly = kind === "EXTENDS" && !possible(c.from, "interface");
			if (
				candidates.some((k) => (!sourceIsClassOnly || k === "class") && possible(c.to, k)) &&
				(!owned || compatibleOwners(c.from, c.to, c.scope!))
			)
				reachable = true;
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
		checkPairs(c, path, diagnostics);
	});
}
