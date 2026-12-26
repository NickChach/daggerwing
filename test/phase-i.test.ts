import { expect, test } from "vitest";
import { parseDocument, structure } from "../src/document.ts";
import { matches } from "../src/paths.ts";
import { compare, type Diagnostic } from "../src/report.ts";
import { semantics } from "../src/semantics.ts";
import { policySchema } from "../src/schema.ts";
import { agreement } from "../src/model.ts";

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
])("%s from %s to %s", (relationship, source, target, valid) => {
	const constraints = [
		{ id: "r", type: "forbid", from: { kind: source }, to: { kind: target }, relationships: [relationship] },
	];
	const issues: Diagnostic[] = [];
	semantics(policySchema.parse({ ...base, constraints }), issues);
	expect(issues.map((d) => d.code)).toEqual(valid ? [] : ["IMPOSSIBLE_ENDPOINTS"]);
});
