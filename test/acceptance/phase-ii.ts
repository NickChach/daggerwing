import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commerce, config, fixture, issue, minimal, read, type Lab, type Row } from "./harness.ts";
import { evaluate, gap, human, report, site } from "./conformance.ts";
import { rule } from "./policies.ts";

export const cases: { id: number; label: string; run: (lab: Lab) => void }[] = [];
function check(id: number, label: string, run: (lab: Lab) => void) {
	cases.push({ id, label, run });
}

const caller = "src/orders/CancelOrder.ts";
const entry = "src/payments/index.ts";
const application = "src/payments/application/refund.ts";
const provider = "src/payments/infrastructure/provider.ts";
const original = readFileSync(join(fixture, caller), "utf8");
const bypass = { [caller]: original.replace("../payments/index", "../payments/application/refund") };
const redirect = { [entry]: 'export { refundWithProvider as refund } from "./infrastructure/provider";' };
const happy = {
	"orders-provider-calls": "satisfied",
	"payments-entry": "satisfied",
	"orders-external-imports": "satisfied",
	"business-cycles": "satisfied",
} as const;
const redirected = { ...happy, "orders-provider-calls": [site(caller, 5, 8, "CALLS")] };
const direct = { ...happy, "payments-entry": [site(caller, 2, 24)] };

function assertRefundTarget(raw: string) {
	const edges = read(raw).edges.filter((e: Row) => e.kind === "CALLS" && e.from === "function:" + caller + "#cancelOrder");
	assert.deepEqual(edges.map((e: Row) => e.to), ["function:" + application + "#refund"]);
}

check(1, "public refund", (lab) => {
	const { raw } = evaluate(lab, commerce, { commerce: true }, happy);
	assertRefundTarget(raw);
});
check(1, "aliased public refund", (lab) => {
	const files = { [caller]: original.replace("{ refund }", "{ refund as pay }").replace("await refund", "await pay") };
	const { raw } = evaluate(lab, commerce, { commerce: true, files }, happy);
	assertRefundTarget(raw);
});
check(1, "unchanged caller reaches provider", (lab) => {
	const { r } = evaluate(lab, commerce, { commerce: true, files: redirect, code: 1 }, redirected);
	assert.partialDeepStrictEqual(r.findings[0], {
		source: { component: "orders", file: caller, name: "cancelOrder" },
		target: { component: "payments", file: provider, name: "refundWithProvider" },
	});
});
check(1, "direct application import", (lab) => {
	const { r, raw } = evaluate(lab, commerce, { commerce: true, files: bypass, code: 1 }, direct);
	assertRefundTarget(raw);
	assert.partialDeepStrictEqual(r.findings[0].target, { component: "payments", file: application });
});

const imports = { ...rule, relationships: ["IMPORTS"] };
const calls = { ...rule, relationships: ["CALLS"] };
const orders = { component: "orders" };
const payments = { component: "payments" };
const cycles = { id: "cycles", type: "acyclic", relationships: ["IMPORTS"] };

check(2, "selector conjunction, alternatives and independent dimensions", (lab) => {
	const to = {
		component: ["orders", "payments"],
		classification: { layer: "application", role: "operation" },
		kind: ["class", "function"],
		name: ["other", "refund"],
		file: ["future/**", "src/payments/**"],
	};
	const match = { ...calls, from: { ...orders, name: "cancelOrder" }, to };
	const constraints = [
		{ ...match, id: "match" },
		{ ...match, id: "owner", to: { ...to, ...orders } },
		{ ...match, id: "path", to: { ...to, file: "src/other/**" } },
		{ ...match, id: "name", to: { ...to, name: "ref*" } },
		{ ...match, id: "kind", to: { ...to, kind: "class" } },
		{ ...match, id: "role", to: { ...to, classification: { layer: "application", role: "adapter" } } },
		{ ...match, id: "layer", to: { ...to, classification: { layer: "infrastructure", role: "operation" } } },
	];
	const role = { values: { operation: { include: [application] }, adapter: { include: [provider] } } };
	const policy = { ...commerce, classifications: { ...commerce.classifications, role }, constraints };
	evaluate(lab, policy, { commerce: true, code: 1 }, {
		match: [site(caller, 5, 8, "CALLS")],
		owner: "satisfied", path: "satisfied", name: "satisfied", kind: "satisfied", role: "satisfied", layer: "satisfied",
	});
});

check(2, "four scopes, excluded file and exact package", (lab) => {
	const files = {
		[caller]: 'import "./local";\nimport "../payments/index";\nimport "node:crypto";\nimport "../outside";',
		"src/orders/local.ts": "export {};",
		"src/outside.ts": 'import "./payments/index";',
		"src/node.d.ts": 'declare module "node:crypto" {}',
	};
	const constraints = [
		...["all", "internal", "cross-component", "external"].map((scope) => ({ ...imports, id: scope, scope, from: orders })),
		{ ...imports, id: "package", to: { package: ["node:fs", "node:crypto"] } },
		{ ...imports, id: "prefix", to: { package: "node:cry" } },
		{ ...imports, id: "outside", from: { file: "src/outside.ts" } },
	];
	const local = site(caller, 1, 8), cross = site(caller, 2, 8), external = site(caller, 3, 8);
	evaluate(lab, { ...commerce, constraints }, { commerce: true, files, code: 1 }, {
		all: [local, cross, external, site(caller, 4, 8)],
		internal: [local], "cross-component": [cross], external: [external],
		package: [external], prefix: "satisfied", outside: "not-applicable",
	});
});

function reordered(raw: string) {
	const graph = read(raw);
	delete graph.configPath;
	graph.nodes.reverse();
	graph.edges.reverse();
	for (const edge of graph.edges) edge.evidence.reverse();
	return graph;
}

check(2, "allowlist intersection, prohibition and reordered evidence", (lab) => {
	const files = {
		[caller]: `import "../payments/a";
import "../payments/b";
import "../payments/c";
import "../payments/b";
import "../payments/d";`,
		"src/payments/a.ts": "export {};",
		"src/payments/b.ts": "export {};",
		"src/payments/c.ts": "export {};",
		"src/payments/d.ts": "export {};",
	};
	const allow = { ...imports, type: "allow-only", scope: "cross-component", from: orders };
	const constraints = [
		{ ...allow, id: "left", to: { file: ["src/payments/a.ts", "src/payments/b.ts", "src/payments/d.ts"] } },
		{ ...allow, id: "right", to: { file: ["src/payments/b.ts", "src/payments/c.ts", "src/payments/d.ts"] } },
		{ ...allow, id: "both", to: payments },
		{ ...imports, id: "block", from: orders, to: { file: "src/payments/b.ts" } },
	];
	const expected = {
		left: [site(caller, 3, 8)], right: [site(caller, 1, 8)], both: "satisfied" as const,
		block: [site(caller, 2, 8), site(caller, 4, 8)],
	};
	const opts = { files, code: 1 };
	const policy = { version: 1, components: commerce.components, constraints };
	const first = evaluate(lab, policy, opts, expected);
	const again = evaluate(
		lab,
		{ ...policy, constraints: constraints.toReversed() },
		{ ...opts, response: reordered(first.raw) },
		expected,
	);
	assert.deepEqual(again.r.findings, first.r.findings);
	assert.deepEqual(again.r.results, first.r.results);
});

const model = "src/model.ts";
const use = "src/use.tsx";
const main = "src/main.ts";
const test = "src/work.test.ts";
const modelSource = `export interface Shape { size: number }
export class Base {}
export function Widget() { return null }
export function work() {}
export const box = { size: 1 };`;

check(3, "all eleven kinds, non-matches and read-only control", (lab) => {
	const files = {
		"tsconfig.json": { compilerOptions: { ...config.compilerOptions, jsx: "preserve" }, include: ["src/**/*"] },
		[model]: modelSource,
		[use]: `import type { Shape } from "./model";
import { Base, Widget, work, box } from "./model";
export class Example extends Base implements Shape { size = 1 }
export function render(value: Shape) {
  work();
  const ref = work;
  box.size = 2;
  return <Widget />;
}
export function read() { return box.size; }`,
		[test]: `import { test } from "node:test";
import { work } from "./model";
test("work", () => { work(); });`,
		"src/types.d.ts": 'declare module "node:test" { export function test(s: string, f: () => void): void }',
		// Metalmark recognises Electron bindings only for an external module.
		"node_modules/electron/index.d.ts": "export declare const ipcRenderer: { send(s: string): void };",
		[main]: `import { ipcRenderer } from "electron";
export function send() { ipcRenderer.send("refund"); }`,
	};
	const constraints: Row[] = [{ ...rule, id: "read-only", from: { name: "read" }, relationships: ["WRITES"] }];
	const expected: Record<string, "satisfied" | ReturnType<typeof site>[]> = { "read-only": "satisfied" };
	const positions: Record<string, [number, number][]> = {
		IMPORTS: [[1, 28], [2, 41]],
		CALLS: [[5, 3]],
		TYPE_DEPENDS_ON: [[4, 31]],
		EXTENDS: [[3, 30]],
		IMPLEMENTS: [[3, 46]],
		READS: [[7, 3], [10, 33], [10, 37]],
		WRITES: [[7, 7]],
		REFERENCES: [[6, 15]],
		RENDERS: [[8, 11]],
		IPC: [[2, 43]],
		TESTS: [[3, 22]],
	};
	for (const [kind, locations] of Object.entries(positions)) {
		const id = kind.toLowerCase().replaceAll("_", "-");
		const file = kind === "TESTS" ? test : kind === "IPC" ? main : use;
		const to = kind === "IPC" ? { kind: "ipc-channel" } : { file: model };
		const match = { ...rule, id, from: { file }, to, relationships: [kind, { kind }] };
		const miss = { ...match, id: "miss-" + id, from: { file: model } };
		constraints.push(match, miss);
		expected[id] = locations.map(([line, column]) => site(file, line, column, kind));
		expected[miss.id] = "satisfied";
	}
	constraints.push({ ...rule, id: "defaults", from: { file: use }, to: { file: model } });
	expected.defaults = Object.entries(positions).flatMap(([kind, locations]) =>
		kind === "IPC" || kind === "TESTS" ? [] : locations.map(([line, column]) => site(use, line, column, kind)),
	);
	evaluate(lab, { ...minimal, constraints }, { files, code: 1 }, expected);
});

check(3, "five forms on one import edge, runtime-only and overlapping filters", (lab) => {
	const file = "src/forms.ts";
	const files = {
		"tsconfig.json": { ...config, compilerOptions: { ...config.compilerOptions, module: "Preserve" } },
		[model]: modelSource,
		[file]: `import type { Shape } from "./model";
import { work } from "./model";
import "./model";
export const lazy = import("./model");
import legacy = require("./model");`,
	};
	const filter = (importKind: string | string[]) => ({ kind: "IMPORTS", importKind });
	const forms = ["type-only", "runtime", "side-effect", "dynamic", "require"];
	const constraints = forms.map((id) => ({ ...rule, id, relationships: [filter(id)] }));
	constraints.push({ ...rule, id: "overlap", relationships: [filter(["runtime", "dynamic"]), filter("runtime")] });
	const { raw } = evaluate(lab, { ...minimal, constraints }, { files, code: 1 }, {
		"type-only": [site(file, 1, 28)], runtime: [site(file, 2, 22)], "side-effect": [site(file, 3, 8)],
		dynamic: [site(file, 4, 28)], require: [site(file, 5, 25)], overlap: [site(file, 2, 22), site(file, 4, 28)],
	});
	const edges = read(raw).edges.filter((edge: Row) => edge.kind === "IMPORTS");
	assert.equal(edges.length, 1);
	assert.deepEqual(edges[0].evidence.map((e: Row) => e.import.kind).sort(), forms.sort());
});

const create = "src/orders/create.ts";
const refund = "src/payments/refund.ts";
const pair = {
	[create]: 'import "../payments/charge";\nimport "../payments/charge";',
	"src/payments/charge.ts": "export {};",
	[refund]: 'import "../orders/find";',
	"src/orders/find.ts": "export {};",
};
const pairPolicy = { version: 1, components: commerce.components, constraints: [cycles] };

check(2, "standalone MDX cannot suppress a TypeScript violation", (lab) => {
	const policy = { ...pairPolicy, scope: { include: ["src/**/*.ts"] }, constraints: [
		{ ...imports, id: "blocked", from: orders, to: payments },
	] };
	const files = {
		[create]: 'import "../payments/refund";',
		[refund]: "export default function B() {}",
		"src/docs/guide.mdx": 'import B from "../payments/refund"\n\n<B />',
	};
	const { raw } = evaluate(lab, policy, { files, strict: true, code: 1 }, { blocked: [site(create, 1, 8)] });
	assert.ok(read(raw).edges.some((e: Row) => e.kind === "RENDERS" && e.evidence[0].file === "src/docs/guide.mdx"));
});

const unassignedPolicy = { ...pairPolicy, scope: { unassigned: "ignore" } };
const shared = "src/shared.ts";
const idle = { [create]: "export {};", [refund]: "export {};" };
check(5, "unassigned sink cannot close a cycle", (lab) => {
	const files = { ...idle, [create]: 'import "../shared";', [shared]: "export {};" };
	evaluate(lab, unassignedPolicy, { files, strict: true }, { cycles: "satisfied" });
});
const dynamic = { ...idle, [shared]: "export function load(s: string) { return import(s); }" };
check(5, "lone computed import from an unassigned file", (lab) => {
	evaluate(lab, unassignedPolicy, { files: dynamic, strict: true }, { cycles: "satisfied" });
});
check(5, "unassigned computed import can close a cycle", (lab) => {
	const files = { ...dynamic, [create]: 'import "../shared";' };
	const { r } = evaluate(lab, unassignedPolicy, { files, strict: true, code: 3 }, { cycles: "indeterminate" });
	gap(r, "cycles", { file: shared, reason: "computed-specifier", from: "function:src/shared.ts#load" });
});

function step(from: string, to: string, file: string, line = 1) {
	return { from, to, evidence: [{ file, line, column: 8 }] };
}
const forward = step("orders", "payments", create);
const back = step("payments", "orders", refund);
const parallel = { ...forward, evidence: [...forward.evidence, ...step("orders", "payments", create, 2).evidence] };

function cycle(r: Row, members: string[], edges: (typeof forward)[]) {
	const finding = r.findings[0];
	function project({ from, to, evidence }: Row) {
		return { from, to, evidence: evidence.map(({ file, line, column }: Row) => ({ file, line, column })) };
	}
	assert.deepEqual(finding.members, members);
	assert.deepEqual(finding.edges.map(project), edges);
	assert.deepEqual(finding.witness.map(project), [forward, back]);
}

check(4, "unrelated file pairs, parallel edges and closed witness", (lab) => {
	const { r } = evaluate(lab, pairPolicy, { files: pair, code: 1 }, { cycles: "cycle" });
	cycle(r, ["orders", "payments"], [parallel, back]);
});
check(4, "removing the closing edge, internal and omitted component controls", (lab) => {
	const files = { ...pair, [refund]: "export {};" };
	evaluate(lab, pairPolicy, { files }, { cycles: "satisfied" });
	const components = { ...commerce.components, third: { include: ["src/third/**"] } };
	const constraints = [{ ...cycles, components: ["orders", "payments"] }];
	const indirect = {
		...files,
		[refund]: 'import "./charge";\nimport "../third/relay";',
		"src/third/relay.ts": 'import "../orders/find";',
	};
	evaluate(lab, { ...pairPolicy, components, constraints }, { files: indirect }, { cycles: "satisfied" });
});
check(4, "one group with tied shortest paths and reordered evidence", (lab) => {
	const components = { ...commerce.components, third: { include: ["src/third/**"] } };
	const files = {
		...pair,
		[create]: pair[create] + '\nimport "../third/relay";',
		"src/third/relay.ts": 'import "../orders/find";',
	};
	const policy = { ...pairPolicy, components };
	const { r, raw } = evaluate(lab, policy, { files, code: 1 }, { cycles: "cycle" });
	cycle(r, ["orders", "payments", "third"], [
		parallel, step("orders", "third", create, 3), back, step("third", "orders", "src/third/relay.ts"),
	]);
	const again = evaluate(lab, policy, { files, code: 1, response: reordered(raw) }, { cycles: "cycle" });
	assert.deepEqual(again.r.findings, r.findings);
});

const loader = "src/orders/load.ts";
const computed = {
	[loader]: `export function loadAdapter(moduleName: string) {
  return import(moduleName);
}`,
};
const computedSite = {
	file: loader, line: 2, column: 10, reason: "computed-specifier", importKind: "dynamic",
	from: "function:src/orders/load.ts#loadAdapter",
};
const access = { ...commerce.constraints[0], from: { ...orders, kind: "file" } };
const writes = { ...rule, id: "writes", from: payments, relationships: ["WRITES"] };
const uncertain = { ...commerce, constraints: [access, writes] };
const incomplete = { "payments-entry": "indeterminate", writes: "satisfied" } as const;

check(5, "computed import in a declaration, unrelated writes and empty selection", (lab) => {
	const constraints = [
		access, writes,
		{ ...imports, id: "empty", from: { file: "src/absent.ts" } },
		{ ...imports, id: "idle", from: { file: provider } },
		{ ...imports, id: "static", from: orders, relationships: [{ kind: "IMPORTS", importKind: "runtime" }], to: { file: provider } },
	];
	const { r } = evaluate(lab, { ...commerce, constraints }, { files: computed, commerce: true }, {
		...incomplete, empty: "not-applicable", idle: "satisfied", static: "satisfied",
	});
	gap(r, "payments-entry", computedSite);
	issue(r, "EMPTY_SELECTION", "binding", "info", { constraint: "empty" });
});
check(5, "confirmed bypass retains the unresolved site and wins over strict uncertainty", (lab) => {
	const options = { commerce: true, files: { ...computed, ...bypass }, code: 1, strict: true, partial: ["payments-entry"] };
	const { r } = evaluate(lab, uncertain, options, { ...incomplete, "payments-entry": direct["payments-entry"] });
	gap(r, "payments-entry", computedSite);
});
// Payments already imports Orders. A possible call back into Payments
// would affect both the direct rule and the possible cycle projection.
const contractPolicy = {
	...pairPolicy,
	constraints: [
		{ ...calls, id: "local", from: orders, to: payments },
		{ ...cycles, relationships: ["CALLS", "IMPORTS"] },
	],
};
const completeCalls = { local: "satisfied", cycles: "satisfied" } as const;
const partialCalls = { local: "indeterminate", cycles: "indeterminate" } as const;
const indirectPolicy = {
	...contractPolicy,
	constraints: [
		{ ...calls, id: "local", scope: "cross-component", from: orders, to: payments },
		contractPolicy.constraints[1],
	],
};
const alternatives = {
	[create]: `function choose(flag: boolean) {
  if (flag) return () => 1;
  return () => 2;
}
export function run(flag: boolean) {
  const fn = choose(flag);
  return fn();
}`,
	[refund]: 'import "../orders/create"; export function refund() {}',
};
check(5, "returned alternatives bound cross-component calls but retain internal uncertainty", (lab) => {
	const { raw } = evaluate(lab, indirectPolicy, { files: alternatives, strict: true }, completeCalls);
	const graph = read(raw);
	assert.equal(graph.callImplementations.length, 1);
	const group = graph.callImplementations[0];
	assert.partialDeepStrictEqual(group, {
		file: create, line: 7, column: 10, basis: "return-values", resolution: "alternatives", exhaustive: true,
	});
	assert.deepEqual(group.candidates.map((c: Row) => [c.file, c.line]), [[create, 2], [create, 3]]);
	const constraints = [
		{ ...calls, id: "internal", scope: "internal", from: { name: "run" }, to: { name: "choose::<return>" } },
		{ ...calls, id: "other", from: { name: "run" }, to: { name: "run" } },
	];
	const { r } = evaluate(lab, { ...pairPolicy, constraints }, {
		files: alternatives, response: reordered(raw), strict: true, code: 3,
	}, { internal: "indeterminate", other: "satisfied" });
	gap(r, "internal", { line: 7, implementation: { exhaustive: true, candidates: group.candidates } });
});
check(5, "private callback suppliers are exhaustive within Orders", (lab) => {
	const files = {
		...alternatives,
		[create]: "function apply(cb: () => void) { cb(); }\nexport function run() { apply(() => 1); apply(() => 2); }",
	};
	const { raw } = evaluate(lab, indirectPolicy, { files, strict: true }, completeCalls);
	const group = read(raw).callImplementations.find((g: Row) => g.basis === "parameter-suppliers");
	assert.partialDeepStrictEqual(group, { file: create, exhaustive: true, resolution: "alternatives" });
	assert.deepEqual(group.candidates.map((c: Row) => c.file), [create, create]);
});
check(5, "partial, absent and mismatched groups cannot rule out Payments", (lab) => {
	const { raw } = lab.invoke(indirectPolicy, { files: alternatives, args: ["-inspect"] });
	const response = reordered(raw);
	const [group] = response.callImplementations;
	const limited = { ...group, resolution: "partial", exhaustive: false, limitations: ["unknown-caller"] };
	for (const groups of [[limited], [], [{ ...group, endColumn: group.endColumn + 2 }], [{ ...group, from: group.candidates[0].id }]]) {
		response.callImplementations = groups;
		const { r } = evaluate(lab, indirectPolicy, { files: alternatives, response, strict: true, code: 3 }, partialCalls);
		for (const result of r.results) {
			assert.equal(result.unresolved.length, 1);
			const evidence = result.unresolved[0].implementation;
			if (groups[0] === limited) assert.partialDeepStrictEqual(evidence, {
				resolution: "partial", exhaustive: false, limitations: ["unknown-caller"], candidates: group.candidates,
			});
			else assert.equal(evidence, undefined);
		}
	}
});
check(5, "possible cross-component implementations never become confirmed edges", (lab) => {
	const { raw } = lab.invoke(indirectPolicy, { files: alternatives, args: ["-inspect"] });
	const response = reordered(raw);
	const group = response.callImplementations[0];
	const { id, file, line, column } = response.nodes.find((n: Row) => n.name === "refund");
	const other = { id, file, line, column };
	const local = group.candidates[0];
	for (const candidates of [[other, local], [local, other], [other]]) {
		group.candidates = candidates;
		group.resolution = candidates.length === 1 ? "resolved" : "alternatives";
		const { r } = evaluate(lab, indirectPolicy, { files: alternatives, response, strict: true, code: 3 }, partialCalls);
		for (const result of r.results) {
			assert.equal(result.unresolved.length, 1);
			assert.deepEqual(result.unresolved[0].implementation.candidates, candidates.length === 1 ? [other] : [local, other]);
		}
	}
});
const callback = "export function run(cb: () => void) { cb(); }";
function contractFiles(source: string) {
	return {
		[create]: source,
		[refund]: 'import { run } from "../orders/create"; export function refund() {}',
	};
}

for (const [label, source, argument, basis, origin, kind] of [
	["injected callback", callback, "refund", "parameter", "project-local", "FunctionType"],
	["injected member", "export function run(port: { refund: () => void }) { port.refund(); }",
		"{ refund }", "runtime-value", "project-local", "FunctionType"],
	["array parameter", 'export function run(items: string[]) { items.push("x"); }',
		"[]", "runtime-value", "standard-library", "MethodSignature"],
] as const) {
	check(5, label + " adds no reverse dependency", (lab) => {
		const files = contractFiles(source);
		files[refund] += "\nrun(" + argument + ");";
		const { raw, r } = evaluate(lab, contractPolicy, { files, strict: true }, completeCalls);
		const graph = read(raw);
		assert.ok(graph.edges.some((e: Row) => e.kind === "IMPORTS" && e.from === "file:" + refund && e.to === "file:" + create));
		assert.partialDeepStrictEqual(graph.unresolved.find((s: Row) => s.file === create), {
			kind: "CALLS", destination: "dynamic", reason: "no-local-target", evidence: { basis, signature: { origin, kind } },
		});
		human(lab, contractPolicy, { files, strict: true }, r);
	});
}

check(5, "an imported callback contract retains its type dependency", (lab) => {
	const files = contractFiles('import type { Refund } from "../payments/refund";\nexport function run(cb: Refund) { cb(); }');
	files[refund] += "\nexport type Refund = () => void;";
	const constraints = [
		contractPolicy.constraints[0],
		{ ...rule, id: "types", relationships: ["TYPE_DEPENDS_ON"], from: orders, to: payments },
	];
	const { raw } = evaluate(lab, { ...pairPolicy, constraints }, { files, strict: true, code: 1 }, {
		local: "satisfied", types: [site(create, 2, 25, "TYPE_DEPENDS_ON")],
	});
	assert.partialDeepStrictEqual(read(raw).unresolved[0], {
		file: create, destination: "dynamic", evidence: { signature: { file: refund, kind: "FunctionType" } },
	});
});

check(5, "a direct call beside an injected callback remains enforceable", (lab) => {
	const files = contractFiles('import { refund } from "../payments/refund";\n' +
		"export function run(cb: () => void) { cb(); refund(); }");
	const { raw } = evaluate(lab, contractPolicy, { files, strict: true, code: 1 }, {
		local: [site(create, 2, 45, "CALLS")], cycles: "cycle",
	});
	assert.partialDeepStrictEqual(read(raw).unresolved[0], { file: create, line: 2, column: 39, destination: "dynamic" });
});

check(5, "standard library calls cannot reach another component or close a cycle", (lab) => {
	const files = {
		[create]: "export function run() { return Number(1); }",
		[refund]: 'import "../orders/create"; export function refund() {}',
	};
	const constraints = [
		{ ...calls, id: "local", from: orders, to: payments },
		{ ...cycles, relationships: ["CALLS", "IMPORTS"] },
	];
	const { raw } = evaluate(lab, { ...pairPolicy, constraints }, { files, strict: true }, {
		local: "satisfied", cycles: "satisfied",
	});
	assert.ok(read(raw).unresolved.some((s: Row) => s.file === create && s.destination === "standard-library"));
});
// Capture the input independently of the verdict under test. Each replay
// changes only call evidence, keeping the source, target and return path fixed.
function callGraph(lab: Lab) {
	const files = contractFiles(callback);
	const { raw } = lab.invoke(contractPolicy, { files, args: ["-inspect"] });
	const response = read(raw);
	delete response.configPath;
	assert.equal(response.unresolved.length, 1);
	const call = response.unresolved[0];
	assert.partialDeepStrictEqual(call, {
		file: create, line: 1, column: 39, kind: "CALLS", reason: "no-local-target", destination: "dynamic",
		evidence: { basis: "parameter", signature: { origin: "project-local", kind: "FunctionType" } },
	});
	return { files, response, call };
}
const standard = { origin: "standard-library", file: "lib.es5.d.ts", kind: "MethodSignature", line: 1, column: 2 };
const external = { ...standard, origin: "external-dependency", file: "index.d.ts", package: "pkg" };
const implementation = { ...standard, origin: "project-local", file: refund, kind: "ArrowFunction" };

check(5, "all reported library contracts leave coverage complete", (lab) => {
	const { files, response, call } = callGraph(lab);
	for (const evidence of [
		{ basis: "runtime-value", signature: { ...standard, origin: "node-builtin", module: "node:fs" } },
		{ basis: "runtime-value", signature: external },
		{ basis: "ambiguous-binding", signatureCandidates: [standard, external] },
	]) {
		call.evidence = evidence;
		evaluate(lab, contractPolicy, { files, response, strict: true }, completeCalls);
	}
});

check(5, "skipped scopes require destination evidence beyond a library signature", (lab) => {
	const { files, response, call } = callGraph(lab);
	call.reason = "unsupported-scope";
	for (const destination of ["node-builtin", "external-dependency"]) {
		call.destination = destination;
		call.evidence = { basis: "module-export", module: destination === "node-builtin" ? "node:fs" : "pkg" };
		evaluate(lab, contractPolicy, { files, response, strict: true }, completeCalls);
	}
	call.destination = "dynamic";
	call.evidence = { basis: "ambiguous-binding", signatureCandidates: [standard, external] };
	const { r } = evaluate(lab, contractPolicy, { files, response, strict: true, code: 3 }, partialCalls);
	const expected = { ...call, evidence: { ...call.evidence, signatureCandidates: [external, standard] } };
	for (const id of ["local", "cycles"]) gap(r, id, expected);
});

check(5, "missing or competing evidence keeps relevant calls uncertain", (lab) => {
	const { files, response, call } = callGraph(lab);
	const policy = { ...pairPolicy, constraints: [
		...contractPolicy.constraints, { ...calls, id: "unrelated", from: payments, to: orders },
	] };
	for (const evidence of [
		{ basis: "parameter" },
		{ basis: "runtime-value", signature: implementation },
		{ basis: "ambiguous-binding", signatureCandidates: [standard, implementation] },
		{ basis: "ambiguous-binding", signature: standard, signatureCandidates: [implementation, standard] },
	]) {
		call.evidence = evidence;
		const { r } = evaluate(lab, policy, { files, response, strict: true, code: 3 }, {
			...partialCalls, unrelated: "satisfied",
		});
		const expected = evidence.signatureCandidates
			? { ...call, evidence: { ...evidence, signatureCandidates: [standard, implementation] } }
			: call;
		for (const id of ["local", "cycles"]) gap(r, id, expected);
	}
	call.destination = "unknown";
	delete call.evidence;
	const { r } = evaluate(lab, contractPolicy, { files, response }, partialCalls);
	for (const id of ["local", "cycles"]) gap(r, id, call);
	human(lab, contractPolicy, { files, response }, r);
	evaluate(lab, contractPolicy, { files, response, strict: true, code: 3 }, partialCalls);
});

check(5, "unindexed local declaration restricts possible destinations", (lab) => {
	const { files, response, call } = callGraph(lab);
	call.destination = "project-local";
	for (const file of [create, refund]) {
		call.evidence = { basis: "unindexed-declaration", declaration: { file, line: 1, column: 1 } };
		if (file === create) evaluate(lab, contractPolicy, { files, response, strict: true }, completeCalls);
		else {
			const { r } = evaluate(lab, contractPolicy, { files, response, strict: true, code: 3 }, partialCalls);
			for (const id of ["local", "cycles"]) gap(r, id, call);
		}
	}
});
check(5, "known external destination cannot violate local restrictions", (lab) => {
	const files = { [loader]: 'import "node:crypto";', "src/node.d.ts": 'declare module "node:crypto" {}' };
	const constraints = [
		access, commerce.constraints[2],
		{ ...imports, id: "local", from: { file: loader }, scope: "internal" },
		{ ...imports, id: "cross", from: { file: loader }, scope: "cross-component" },
	];
	const { raw } = evaluate(lab, { ...commerce, constraints }, { files, commerce: true, strict: true }, {
		"payments-entry": "satisfied", "orders-external-imports": "satisfied", local: "satisfied", cross: "satisfied",
	});
	assert.ok(read(raw).edges.some((e: Row) => e.to === "package:node:crypto"));
});
check(5, "fallback edge and unresolved record are one unverified site", (lab) => {
	const files = { [loader]: 'import "../payments/missing";' };
	const constraints = [access, { ...imports, id: "guess", to: { file: "src/payments/missing" } }];
	const { r, raw } = evaluate(lab, { ...commerce, constraints }, { files, commerce: true }, {
		"payments-entry": "indeterminate", guess: "indeterminate",
	});
	const fallback = { file: loader, line: 1, column: 8, reason: "relative-path", specifier: "../payments/missing" };
	const graph = read(raw);
	assert.ok(graph.edges.some((e: Row) => e.evidence.some((s: Row) => s.import?.resolution === "relative-path")));
	assert.partialDeepStrictEqual(graph.unresolved[0], fallback);
	gap(r, "payments-entry", fallback);
	gap(r, "guess", fallback);
});
check(5, "ambiguous owner cannot close a speculative cycle", (lab) => {
	const shared = "src/shared.ts";
	const components = {
		orders: { include: ["src/orders/**", shared] },
		payments: { include: ["src/payments/**", shared] },
	};
	const files = { [shared]: "export {};", [create]: 'import "../shared";', [refund]: 'import "../shared";' };
	const { r } = evaluate(lab, { ...pairPolicy, components }, { files, code: 1 }, { cycles: "indeterminate" });
	issue(r, "AMBIGUOUS_OWNER", "binding", "error", { file: shared, candidates: ["orders", "payments"] });
});

check(6, "same project in human and JSON reports", (lab) => {
	const options = { commerce: true, files: redirect, code: 1 };
	const { r } = evaluate(lab, commerce, options, redirected);
	human(lab, commerce, options, r);
});
check(6, "warning succeeds locally and in strict CI", (lab) => {
	const policy = structuredClone(commerce);
	policy.constraints[1].severity = "warning";
	for (const strict of [false, true]) {
		const options = { commerce: true, files: redirect, strict };
		const { r } = evaluate(lab, policy, options, redirected);
		human(lab, policy, options, r);
	}
});
check(6, "strict confirmed error", (lab) => {
	evaluate(lab, commerce, { commerce: true, files: bypass, code: 1, strict: true }, direct);
});
check(6, "strict relevant uncertainty", (lab) => {
	const options = { commerce: true, files: computed, code: 3, strict: true };
	const { r } = evaluate(lab, uncertain, options, incomplete);
	gap(r, "payments-entry", computedSite);
	human(lab, uncertain, options, r);
});
check(6, "strict partial coverage still blocks a warning-level violation", (lab) => {
	const policy = { ...uncertain, constraints: [{ ...access, severity: "warning" }, writes] };
	const options = { commerce: true, files: { ...computed, ...bypass }, partial: ["payments-entry"] };
	for (const strict of [false, true]) {
		const { r } = evaluate(lab, policy, { ...options, strict, code: strict ? 3 : 0 }, {
			...incomplete, "payments-entry": direct["payments-entry"],
		});
		gap(r, "payments-entry", computedSite);
	}
});
check(6, "strict invalid input stops before analysis", (lab) => {
	const { r } = report(lab, { ...commerce, version: 2 }, { strict: true, code: 2 });
	issue(r, "UNSUPPORTED_VERSION", "structure", "error", { path: "/version" });
});
check(6, "unusable evidence never yields a verdict", (lab) => {
	for (const fail of [false, true]) {
		const { r } = report(lab, commerce, { strict: true, code: 4, response: "{", fail });
		issue(r, fail ? "ANALYSIS_FAILED" : "INVALID_OUTPUT", "analysis");
	}
});
