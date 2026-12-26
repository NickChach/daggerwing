import { expect, test } from "vitest";
import { parseDocument, structure } from "../src/policy/document.ts";
import { matches } from "../src/mapping/paths.ts";
import { compare, type Diagnostic } from "../src/model.ts";
import { semantics } from "../src/policy/semantics.ts";
import { policySchema } from "../src/policy/schema.ts";
import { agreement } from "../src/mapping/selectors.ts";

const base = { version: 1, components: { app: { include: ["src/**"] } }, constraints: [] };

test("duplicate keys are checked per object and use escaped JSON pointers", () => {
	const issues: Diagnostic[] = [];
	parseDocument(Buffer.from('[{"a/b~":1},{"a/b~":2,"a\\u002fb~":3}]'), issues);
	expect(issues).toMatchObject([{ code: "DUPLICATE_KEY", path: "/1/a~1b~0" }]);
});

test("a forbidden map key cannot disappear during Zod record parsing", () => {
	const issues: Diagnostic[] = [];
	const components = JSON.parse('{"__proto__":{},"app":{"include":["src/**"]}}');
	expect(structure({ ...base, components }, issues)).toBeUndefined();
	expect(issues).toMatchObject([{ code: "UNKNOWN_PROPERTY", path: "/components/__proto__" }]);
});

test("selector errors identify the nested property", () => {
	const issues: Diagnostic[] = [];
	const constraints = [{ id: "rule", type: "forbid", from: { kind: "Function" }, to: { all: true } }];
	structure({ ...base, constraints }, issues);
	expect(issues).toMatchObject([{ path: "/constraints/0/from/kind", constraint: "rule" }]);
});

test("a wildcard in one segment cannot mask a case mismatch deeper in the tree", () => {
	const patterns = ["src/*.ts", "src/**/Order.ts"];
	expect(matches("src/order.ts", patterns)).toBe(true);
	expect(matches("src/child/order.ts", patterns)).toBe(false);
	expect(matches("src/child/Order.ts", patterns)).toBe(true);
});

test("sort paths by Unicode code point, including supplementary characters", () => {
	expect(["🦋", "\ue000", "z"].sort(compare)).toEqual(["z", "\ue000", "🦋"]);
});

test("a disputed binding can still give a definite selector answer", () => {
	const binding = { state: "ambiguous", candidates: ["a", "b"] } as const;
	const owner = { ...binding, candidates: [...binding.candidates] };
	expect(agreement(owner, ["a", "b"])).toBe(true);
	expect(agreement(owner, ["c"])).toBe(false);
	expect(agreement(owner, ["a"])).toBeUndefined();
});

test.each([
	["EXTENDS", "class", "interface", false],
	["EXTENDS", "interface", "interface", true],
	["REFERENCES", "function", "enum", false],
	["READS", "method", "enum-member", true],
	["IPC", "function", "function", false],
	["IPC", "function", "ipc-handler", true],
	["IPC", "ipc-handler", "function", true],
	["RENDERS", "function", "method", false],
	["RENDERS", "function", "variable", true],
	["WRITES", "interface", "variable", false],
	["WRITES", "function", "variable", true],
])("%s from %s to %s", (relationship, source, target, valid) => {
	const constraints = [
		{ id: "r", type: "forbid", from: { kind: source }, to: { kind: target }, relationships: [relationship] },
	];
	const issues: Diagnostic[] = [];
	semantics(policySchema.parse({ ...base, constraints }), issues);
	expect(issues.map((d) => d.code)).toEqual(valid ? [] : ["IMPOSSIBLE_ENDPOINTS"]);
});

test("mixed allowlists warn when IPC can enter scope but cannot reach the allowed function", () => {
	const constraints = [
		{
			id: "r",
			type: "allow-only",
			scope: "all",
			from: { kind: "function" },
			to: { kind: "function" },
			relationships: ["IPC", "CALLS"],
		},
	];
	const issues: Diagnostic[] = [];
	semantics(policySchema.parse({ ...base, constraints }), issues);
	expect(issues).toMatchObject([
		{ code: "UNREACHABLE_RELATIONSHIP_TARGET", severity: "warning", message: expect.stringContaining("IPC") },
	]);
});

test("cross-component rules require two declared owners even with unrestricted selectors", () => {
	const constraints = [
		{
			id: "r",
			type: "forbid",
			scope: "cross-component",
			from: { all: true },
			to: { all: true },
			relationships: ["IMPORTS"],
		},
	];
	const issues: Diagnostic[] = [];
	semantics(policySchema.parse({ ...base, constraints }), issues);
	expect(issues).toMatchObject([{ code: "IMPOSSIBLE_ENDPOINTS", severity: "error", constraint: "r" }]);
	const components = { ...base.components, future: { include: ["future/**"] } };
	const valid: Diagnostic[] = [];
	semantics(policySchema.parse({ ...base, components, constraints }), valid);
	expect(valid).toEqual([]);
});

test("choice errors preserve the invalid item index in selectors and relationship filters", () => {
	const constraints = [
		{
			id: "r",
			type: "forbid",
			from: { kind: ["file", "invalid"] },
			to: { all: true },
			relationships: [{ kind: "IMPORTS", importKind: ["runtime", "bad"] }],
		},
	];
	const issues: Diagnostic[] = [];
	structure({ ...base, constraints }, issues);
	expect(issues.map((d) => d.path)).toEqual([
		"/constraints/0/from/kind/1",
		"/constraints/0/relationships/0/importKind/1",
	]);
});

test("Policy defaults exclude IPC and TESTS while both remain valid evidence and explicit selections", async () => {
	const model = await import("../src/model.ts");
	expect(model).not.toHaveProperty("defaults");
	expect(model.relationshipKinds).toContain("IPC");
	expect(model.relationshipKinds).toContain("TESTS");

	const rule = { id: "targets", type: "allow-only", scope: "all", from: { all: true }, to: { package: "zod" } };
	function warnings(relationships?: string[]) {
		const issues: Diagnostic[] = [];
		semantics(policySchema.parse({ ...base, constraints: [{ ...rule, relationships }] }), issues);
		return issues.map((issue) => issue.message.split(" ")[0]);
	}
	expect(warnings()).toEqual([
		"CALLS", "TYPE_DEPENDS_ON", "EXTENDS", "IMPLEMENTS", "READS", "WRITES", "REFERENCES", "RENDERS",
	]);
	expect(warnings(["IMPORTS", "IPC", "TESTS"])).toEqual(["IPC", "TESTS"]);
});
