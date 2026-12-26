import { commerce, minimal, type Row } from "./harness.ts";

export const all = { all: true };
export const rule = { id: "rule", type: "forbid", from: all, to: all };
export const kinds =
	"file package function class interface type-alias enum enum-member variable method property ipc-handler ipc-channel ipc-bridge".split(
		" ",
	);
export const relations =
	"IMPORTS CALLS TYPE_DEPENDS_ON EXTENDS IMPLEMENTS READS WRITES REFERENCES RENDERS IPC TESTS".split(" ");
export const imports = ["type-only", "runtime", "side-effect", "dynamic", "require"];
export const complete = structuredClone(commerce);
Object.assign(complete, { $schema: "https://example.invalid/schema", description: " example " });
complete.scope.exclude = [];
complete.components.orders.description = "Orders";
complete.components.orders.exclude = [];
complete.interfaces["payments-api"].description = "API";
complete.classifications.layer.values.application.exclude = [];
complete.classifications.layer.requiredFor.component = ["payments"];
complete.constraints.push({
	...rule,
	id: "rule-2",
	description: "example",
	severity: "warning",
	from: {
		component: ["orders", "payments"],
		classification: { layer: ["application"] },
		file: ["src/**"],
		kind: ["function"],
		name: ["refund"],
	},
	to: { kind: "function" },
	scope: "internal",
	relationships: [{ kind: "CALLS" }],
});
complete.constraints[2].relationships = [{ kind: "IMPORTS", importKind: imports }];
complete.constraints[2].to.package = ["node:crypto"];
export function change(path: string, value?: unknown, base: Row = complete) {
	const copy = structuredClone(base);
	const keys = path.slice(1).split("/");
	const key = keys.pop()!;
	const target = keys.reduce((obj, k) => obj[k], copy);
	if (value === undefined) delete target[key];
	else target[key] = value;
	return copy;
}
export const examples: { label: string; policy: unknown; valid: boolean }[] = [];
function accept(label: string, policy: unknown) {
	examples.push({ label, policy, valid: true });
}
function reject(label: string, policy: unknown) {
	examples.push({ label, policy, valid: false });
}
accept("minimal defaults", minimal);
accept("Commerce", commerce);
accept("all optional shapes", complete);
accept("empty optional maps", { ...minimal, scope: {}, interfaces: {}, classifications: {} });
accept("operator defaults", { ...minimal, constraints: [rule, { id: "cycles", type: "acyclic" }] });
for (const scope of ["internal", "cross-component", "all", "external"]) {
	accept(scope, { ...commerce, constraints: [{ ...rule, scope, relationships: ["IMPORTS"] }] });
}
for (const kind of relations) {
	accept(kind, { ...minimal, constraints: [{ ...rule, relationships: [kind, { kind }] }] });
}
for (const value of imports) accept(value, change("/constraints/2/relationships/0/importKind", value));
accept("element kinds", { ...minimal, constraints: [{ ...rule, to: { kind: kinds }, relationships: relations }] });
accept("error severity", change("/constraints/4/severity", "error"));
accept("all owners", change("/classifications/layer/requiredFor", {}));
accept("scalar choices", change("/constraints/4/from", { name: "refund", file: "src/**", kind: "function" }));
const dimension = "/classifications/layer";
const api = "/interfaces/payments-api";
const selector = "/constraints/4/from";
const rel = "/constraints/2/relationships/0";
const shapes = [
	"",
	"/scope",
	"/components/orders",
	dimension,
	dimension + "/values/application",
	dimension + "/requiredFor",
	api,
	selector,
	rel,
];
for (const [i, fields] of ["from interface", "from to", "from to scope", "", "from to"].entries()) {
	const path = "/constraints/" + i;
	shapes.push(path);
	for (const field of ["id", "type", ...fields.split(" ").filter(Boolean)])
		reject("missing " + path + "/" + field, change(path + "/" + field));
	const allowed = [
		fields,
		"relationships",
		...(i === 3 ? ["components"] : []),
		...(i === 1 || i === 4 ? ["scope"] : []),
	]
		.join(" ")
		.split(" ");
	for (const field of ["from", "to", "interface", "scope", "relationships", "components"]) {
		if (allowed.includes(field) && !(i === 0 && field === "relationships")) continue;
		const value = (
			{
				from: all,
				to: all,
				interface: "payments-api",
				scope: "all",
				relationships: ["IMPORTS"],
				components: ["orders"],
			} as Row
		)[field];
		reject("forbidden " + path + "/" + field, change(path + "/" + field, value));
	}
}
for (const path of shapes) {
	reject("extra " + path, change(path + "/unknown", true));
	reject("null " + path, path ? change(path, null) : null);
}
for (const path of [
	"/version",
	"/components",
	"/constraints",
	"/components/orders/include",
	dimension + "/values",
	dimension + "/values/application/include",
	api + "/component",
	api + "/entryPoints",
	rel + "/kind",
]) {
	reject("missing " + path, change(path));
}
for (const path of [
	"/scope/include",
	"/components/orders/include",
	dimension + "/values/application/include",
	dimension + "/requiredFor/component",
	api + "/entryPoints",
	"/constraints/3/components",
	"/constraints/1/relationships",
	rel + "/importKind",
	"/constraints/2/to/package",
	...["kind", "file", "name", "component", "classification/layer"].map((k) => selector + "/" + k),
]) {
	reject("empty " + path, change(path, []));
	reject("nested " + path, change(path, [["orders"]]));
}
const invalid: Row = {
	"/version": [2, 1.5, "1", false],
	"/name": ["", " \t"],
	"/description": [42],
	"/$schema": [" "],
	"/scope/unassigned": ["warn"],
	"/scope/exclude": [true],
	"/components": [{}, []],
	"/constraints": [{}],
	"/classifications": [[]],
	"/interfaces": [[]],
	"/components/orders/include": ["src/**"],
	"/components/orders/exclude": [[1]],
	"/components/orders/description": [""],
	[dimension + "/values"]: [{}],
	[dimension + "/requiredFor/exclude"]: [false],
	[dimension + "/values/application/exclude"]: [false],
	[api + "/component"]: [["payments"]],
	[api + "/description"]: [""],
	[api + "/entryPoints"]: ["index.ts", ["src/*"], ["src/?.ts"]],
	"/constraints/0/interface": [["payments-api"]],
	"/constraints/1/type": ["require"],
	"/constraints/1/severity": ["ERROR"],
	"/constraints/1/rationale": [" "],
	"/constraints/1/scope": ["local"],
	"/constraints/1/relationships": [["calls"], "CALLS", [{ kind: "CALLS", importKind: "runtime" }]],
	"/constraints/3/components": ["orders"],
	[rel + "/kind"]: ["OTHER"],
	[rel + "/importKind"]: ["static"],
	[selector]: [
		{},
		{ all: false },
		{ all: 1 },
		{ all: true, component: "orders" },
		{ classification: {} },
		{ name: " " },
		{ kind: "Function" },
		{ package: "" },
	],
	"/constraints/2/to/package": [" "],
	"/constraints/4/description": [""],
};
for (const [path, values] of Object.entries(invalid))
	for (const value of values as unknown[]) reject(path + " " + JSON.stringify(value), change(path, value));
for (const id of ["A", "1id", "a_", "-a", "a--b", "a-", "a\n", ""])
	reject("id " + JSON.stringify(id), change("/constraints/0/id", id));
for (const path of [
	"/components",
	"/interfaces",
	"/classifications",
	dimension + "/values",
	selector + "/classification",
]) {
	const map = path
		.slice(1)
		.split("/")
		.reduce((o, k) => o[k], complete);
	reject("invalid map key " + path, change(path + "/Bad", Object.values(map)[0]));
}
for (const path of [
	api + "/component",
	dimension + "/requiredFor/component",
	"/constraints/0/interface",
	"/constraints/3/components/0",
	selector + "/component",
	selector + "/classification/layer",
]) {
	reject("invalid reference id " + path, change(path, "Bad"));
}
export const invalidPaths = [
	"",
	"/src",
	"C:src",
	"C:/src",
	"a\\b",
	"a\0b",
	"a//b",
	"src/",
	"././a",
	"a/./b",
	"../src",
	"a/../b",
	"x**y",
	"a/***",
];
for (const path of invalidPaths) {
	reject("pattern " + JSON.stringify(path), change("/components/orders/include", [path]));
	reject("project " + JSON.stringify(path), change("/project", path));
}
for (const path of ["*.json", "a?.json"]) reject(path, change("/project", path));
