import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { commerce, config, graph, issue, minimal, read, type Lab, type Row } from "./harness.ts";
import { change, examples, rule } from "./policies.ts";

export const cases: { id: number; label: string; run: (lab: Lab, build: string) => void | Promise<void> }[] = [];
function check(id: number, label: string, run: (typeof cases)[number]["run"]) {
	cases.push({ id, label, run });
}
const file = "src/empty.ts";
const one = graph([file]);
const none = { include: ["future/**"] };
const binding = (state: string, ...candidates: string[]) => ({ state, candidates });
const real = { files: { [file]: "export {};" } };
const minimalReport = {
	command: "inspect",
	reportVersion: 1,
	status: "success",
	specification: { path: "daggerwing.json", version: 1 },
	project: "tsconfig.json",
	summary: {
		sourceFiles: 1,
		governedFiles: 1,
		assignedFiles: 1,
		unassignedFiles: 0,
		ambiguousFiles: 0,
		collisionFiles: 0,
	},
	files: [{ file, scope: "governed", ownership: binding("assigned", "app"), classifications: {}, declarations: [] }],
	components: [{ id: "app", files: [file] }],
	classifications: [],
	interfaces: [],
	selections: [],
	diagnostics: [],
};
function invalid(l: Lab, p: unknown, stage: string, code?: string, path?: string) {
	const { r } = l.run(p, { code: 2 });
	if (code) return issue(r, code, stage, "error", path ? { path } : {});
	assert.ok(r.diagnostics.some((d: Row) => d.stage === stage && d.severity === "error"));
}
const json = JSON.stringify(minimal);
const named = (s: string) => json.replace("{", '{"name":"' + s + '",');
check(1, "UTF-8 and escaped pair", (l) => {
	for (const text of ["κόσμος 🦋", "\\ud83e\\udd8b"]) l.run(named(text));
});
for (const [label, p, code] of [
	[
		"malformed bytes",
		Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xc3, 0x28]), Buffer.from('",' + json.slice(1))]),
		"INVALID_ENCODING",
	],
	["comment", "/*a*/" + json, "INVALID_JSON"],
	["comma", json.slice(0, -1) + ",}", "INVALID_JSON"],
	["duplicate root", '{"version":1,' + json.slice(1), "DUPLICATE_KEY"],
	["nested duplicate", json.replace('"include"', '"include":["src/**"],"include"'), "DUPLICATE_KEY"],
	["escaped duplicate", json.replace('"include"', '"\\u0069nclude":["src/**"],"include"'), "DUPLICATE_KEY"],
	[
		"deep duplicate",
		JSON.stringify(commerce).replace('"layer":"infrastructure"', '"layer":"application","layer":"infrastructure"'),
		"DUPLICATE_KEY",
	],
	["high surrogate", named("\\ud800")],
	["low surrogate", named("\\udc00")],
] as const)
	check(1, label, (l) => {
		invalid(l, p, "parse", code);
	});
for (const { label, policy, valid } of examples)
	check(2, label, (l) => {
		if (valid) l.run(policy);
		else invalid(l, policy, "structure");
	});
const forward = {
	constraints: commerce.constraints,
	...Object.fromEntries(Object.entries(commerce).filter(([k]) => k !== "constraints")),
	classifications: { ...commerce.classifications, runtime: { values: { application: none } } },
};
check(2, "explicit mapping defaults agree with omissions", (l) => {
	const data = graph([file, "other.ts"]);
	const defaults = {
		...minimal,
		project: "./tsconfig.json",
		scope: { exclude: [], unassigned: "warning" },
		components: { app: { include: ["src/**"], exclude: [] } },
		interfaces: {},
		classifications: {},
	};
	const r = l.inspect(minimal, data);
	issue(r, "UNASSIGNED_FILE", "binding", "warning", { file: "other.ts" });
	assert.deepEqual(l.inspect(defaults, data), r);
});
check(3, "forward references and local value names", (l) => {
	l.run({
		...forward,
		constraints: [
			...forward.constraints,
			{ ...rule, from: { classification: { layer: "application", runtime: "application" } } },
		],
	});
});
for (const [path, value] of [
	["/constraints/1/id", "payments-entry"],
	["/constraints/0/interface", "missing"],
	["/constraints/0/from/component", "future"],
	["/constraints/3/components/1", "unknown"],
	["/interfaces/payments-api/component", "missing"],
	["/classifications/layer/requiredFor/component", "missing"],
	["/constraints/1/to/classification/layer", "domian"],
] as const)
	check(3, path, (l) => {
		invalid(
			l,
			change(path, value, commerce),
			"semantics",
			path.endsWith("/id") ? "DUPLICATE_ID" : "UNKNOWN_REFERENCE",
			path,
		);
	});
check(3, "unknown dimension and value from another dimension", (l) => {
	const path = "/constraints/1/to/classification";
	for (const key of ["missing", "runtime"])
		invalid(l, change(path, { [key]: "infrastructure" }, forward), "semantics", "UNKNOWN_REFERENCE", path + "/" + key);
});
check(4, "root only, no compiler, no overrides", (l) => {
	issue(l.run(undefined, { ancestor: true, code: 2 }).r, "POLICY_NOT_FOUND", "invocation");
	l.run(minimal);
	issue(
		l.run(minimal, { args: ["-validate", "-config", "../daggerwing.json"], code: 4 }).r,
		"INVALID_ARGUMENTS",
		"invocation",
	);
	invalid(l, { ...minimal, project: "../tsconfig.json" }, "structure");
	assert.deepEqual(l.inspect(minimal, undefined, 0, false, real), minimalReport);
});
check(5, "nested project rebases paths but keeps opaque IDs", (l) => {
	const project = "config/tsconfig.json";
	const r = l.inspect({ ...minimal, project: "./" + project }, undefined, 0, false, {
		project,
		files: {
			[project]: { ...config, include: ["../src/**/*.ts"] },
			"src/Order.ts": "export function order() {}",
		},
	});
	assert.deepEqual(r.components, [{ id: "app", files: ["src/Order.ts"] }]);
	assert.deepEqual(r.files[0].declarations, ["function:../src/Order.ts#order"]);
});
check(4, "nested config selected from root", (l) => {
	const project = "config/tsconfig.json";
	const r = l.inspect({ ...minimal, project }, undefined, 0, false, {
		project,
		files: { ...real.files, [project]: { ...config, include: ["../src/**/empty.ts"] } },
	});
	assert.deepEqual(r, { ...minimalReport, project });
});
check(5, "segment wildcards, punctuation, case, exclusions", (l) => {
	const yes = [
		".dot.ts",
		"a.ts",
		"abc.ts",
		"🦋.js",
		"Order.ts",
		"order.ts", // Both spellings match src/*.ts at this depth.
		".d/Order.ts",
		"a/b/Order.ts",
		"[x]{a}!.txt",
		"orders/x.ts",
	];
	const no = ["ab.js", "a/b/order.ts", "a/b.ts", "x.txt", "orders2/x.ts", "skip/Order.ts"];
	const app = {
		include: ["./src/*.ts", "src/?.js", "src/**/Order.ts", "src/[x]{a}!.txt", "src/orders/**", "src/skip/Order.ts"],
		exclude: ["src/skip/**"],
	};
	const r = l.inspect({ ...minimal, components: { app } }, graph([...yes, ...no].map((s) => "src/" + s)));
	assert.deepEqual(r.components, [{ id: "app", files: yes.map((s) => "src/" + s).sort() }]);
	assert.equal(r.summary.unassignedFiles, no.length);
});
check(5, "invalid authored paths", (l) => {
	for (const e of examples.filter((e) => /^(pattern|project) /.test(e.label))) invalid(l, e.policy, "structure");
});
const collision = graph([file, "src/./empty.ts", file, "src/b.ts"]);
function checkCollision(l: Lab) {
	const r = l.inspect(minimal, collision, 1);
	issue(r, "PATH_COLLISION", "binding", "error", { file });
	assert.equal(r.summary.collisionFiles, 2);
	assert.deepEqual(
		r.files.filter((f: Row) => f.file === file).map((f: Row) => [f.sourceId, f.ownership]),
		[
			["src/./empty.ts", binding("collision")],
			[file, binding("collision")],
		],
	);
	assert.deepEqual(r.components, [{ id: "app", files: ["src/b.ts"] }]);
}
check(5, "normalisation collision", checkCollision);
check(6, "real Commerce graph", (l) => {
	const { raw, r } = l.run(commerce, { commerce: true, args: ["-inspect"] });
	assert.equal(read(raw).sourceFiles.length, 5);
	assert.equal(r.summary.assignedFiles, 5);
});
check(6, "real graph larger than one MiB", (l) => {
	const count = 9000;
	const text = Array.from({ length: count }, (_, i) => "export const item" + i + " = " + i + ";").join("\n");
	const { raw, r } = l.run(minimal, { args: ["-inspect"], files: { [file]: text } });
	assert.ok(statSync(raw).size > 1024 * 1024);
	assert.equal(r.files[0].declarations.length, count);
	assert.ok(r.files[0].declarations.includes("variable:src/empty.ts#item8999"));
});
for (const [label, response, fail] of [
	["invalid", "bad"],
	["truncated", '{"nodes":['],
	["missing inventory", {}],
	["bad inventory", graph([file], { sourceFiles: [1] })],
	["failed", one, true],
] as const) {
	check(6, label, (l) => {
		issue(
			l.run(minimal, { args: ["-inspect"], code: 4, response, fail }).r,
			fail ? "ANALYSIS_FAILED" : "INVALID_OUTPUT",
			"analysis",
		);
	});
}
check(7, "node-less file, omitted scope equals empty", (l) => {
	for (const p of [minimal, { ...minimal, scope: {} }])
		assert.deepEqual(l.inspect(p, undefined, 0, false, real), minimalReport);
});
check(7, "scope precedence", (l) => {
	const r = l.inspect(
		{ ...minimal, scope: { include: ["src/**"], exclude: ["src/x", "else"] } },
		graph([file, "src/x", "else", "other", "../project2/y"]),
	);
	assert.deepEqual(
		r.files.map((f: Row) => [f.file, f.scope]),
		[
			["../project2/y", "outside-root"],
			["else", "excluded"],
			["other", "not-included"],
			[file, "governed"],
			["src/x", "excluded"],
		],
	);
	for (const f of r.files)
		if (f.scope !== "governed") {
			assert.equal(f.ownership, null);
			assert.deepEqual(f.classifications, {});
		}
});
const empty = { ...minimal, scope: { exclude: ["**"] } };
check(7, "empty scope", (l) => {
	for (const strict of [false, true])
		issue(l.inspect(empty, one, strict ? 3 : 0, strict), "EMPTY_SCOPE", "binding", "warning", { coverageGap: true });
});
const ambiguous = {
	...minimal,
	components: { z: { include: [file] }, app: minimal.components.app, b: { include: ["src/*"] } },
};
const unowned = (unassigned: string) => ({ ...minimal, scope: { unassigned }, components: { app: none } });
check(8, "collision", checkCollision);
check(8, "specificity cannot break ties", (l) => {
	const r = l.inspect(ambiguous, graph([file, "src/a/b.ts"]), 1);
	const candidates = ["app", "b", "z"];
	issue(r, "AMBIGUOUS_OWNER", "binding", "error", { file, candidates });
	assert.deepEqual(r.files[1].ownership, binding("ambiguous", ...candidates));
	assert.deepEqual(r.components, [
		{ id: "app", files: ["src/a/b.ts"] },
		{ id: "b", files: [] },
		{ id: "z", files: [] },
	]);
});
for (const mode of ["ignore", "warning", "error"])
	check(8, mode, (l) => {
		const r = l.inspect(unowned(mode), one, mode === "error" ? 1 : 0);
		assert.deepEqual(r.files[0].ownership, binding("unassigned"));
		if (mode === "ignore") assert.ok(!r.diagnostics.some((d: Row) => d.code === "UNASSIGNED_FILE"));
		else issue(r, "UNASSIGNED_FILE", "binding", mode, { file });
	});
const order = "src/orders/CancelOrder.ts",
	index = "src/payments/index.ts",
	audit = "src/payments/application/audit.ts",
	refund = "src/payments/application/refund.ts",
	provider = "src/payments/infrastructure/provider.ts";
const redirect = {
	[index]: "// " + index + '\nexport { refundWithProvider as refund } from "./infrastructure/provider";\n',
};
check(8, "Commerce re-export keeps declaration ownership", (l) => {
	const p = {
		...commerce,
		constraints: [
			...commerce.constraints,
			{
				...rule,
				from: {
					name: "refundWithProvider",
					component: "payments",
					file: provider,
					classification: { layer: "infrastructure" },
				},
			},
		],
	};
	for (const files of [{}, redirect]) {
		const r = l.inspect(p, undefined, 0, false, { commerce: true, files });
		assert.deepEqual(r.components, [
			{ id: "orders", files: [order] },
			{ id: "payments", files: [audit, refund, index, provider] },
		]);
		assert.deepEqual(
			r.files.map((f: Row) => [f.file, f.classifications.layer, f.declarations]),
			[
				[order, binding("absent"), ["function:" + order + "#cancelOrder"]],
				[audit, binding("assigned", "application"), ["function:" + audit + "#recordRefund"]],
				[refund, binding("assigned", "application"), ["function:" + refund + "#refund"]],
				[index, binding("absent"), []],
				[provider, binding("assigned", "infrastructure"), ["function:" + provider + "#refundWithProvider"]],
			],
		);
		assert.deepEqual(r.interfaces, [
			{ id: "payments-api", component: "payments", entryPoints: [{ file: index, state: "bound" }] },
		]);
		selection(r, "rule", "from", 1);
	}
});
const optional = { values: { server: none } };
const required = { ...optional, requiredFor: {} };
const restricted = { ...optional, requiredFor: { component: "app" } };
const uncertain = { ...unowned("ignore"), classifications: { layer: restricted } };
const missing = { ...minimal, classifications: { layer: required } };
check(9, "independent dimensions, coverage and exclusions", (l) => {
	const files = ["a", "b", "c", "d", "e", "f"].map((x) => "src/" + x);
	const [a, b, c, d, e, f] = files;
	const p = {
		...minimal,
		components: { app: { include: [a, b, c, d] }, other: { include: [e] } },
		classifications: {
			layer: {
				requiredFor: { component: ["app"], exclude: [a, d] },
				values: { x: { include: [a, b, c, d, e], exclude: [c, d] }, y: { include: [b] } },
			},
			runtime: { values: { server: { include: ["src/**"] } } },
		},
	};
	const r = l.inspect(p, graph(files), 1);
	assert.deepEqual(r.classifications, [
		{ id: "layer", assigned: 2, absent: 1, missing: 1, ambiguous: 1, undetermined: 1 },
		{ id: "runtime", assigned: 6, absent: 0, missing: 0, ambiguous: 0, undetermined: 0 },
	]);
	assert.deepEqual(
		r.files.map((v: Row) => v.classifications.layer),
		[
			binding("assigned", "x"),
			binding("ambiguous", "x", "y"),
			binding("missing"),
			binding("absent"),
			binding("assigned", "x"),
			binding("undetermined"),
		],
	);
	for (const v of r.files) assert.deepEqual(v.classifications.runtime, binding("assigned", "server"));
	issue(r, "CLASSIFICATION_CONFLICT", "binding", "error", { file: b, dimension: "layer", candidates: ["x", "y"] });
	issue(r, "REQUIRED_VALUE_MISSING", "binding", "error", { file: c, dimension: "layer" });
	issue(r, "UNCERTAIN_COVERAGE", "binding", "warning", { file: f, dimension: "layer", coverageGap: true });
});
check(9, "empty coverage requires every file", (l) => {
	assert.deepEqual(l.inspect(missing, one, 1).files[0].classifications.layer, binding("missing"));
	assert.deepEqual(
		l.inspect({ ...minimal, classifications: { layer: optional } }, one).files[0].classifications.layer,
		binding("absent"),
	);
});
function selection(r: Row, constraint: string, side: string, matches: number, uncertain = 0) {
	assert.deepEqual(
		r.selections.filter((s: Row) => s.constraint === constraint && s.side === side),
		[{ constraint, side, matches, uncertain }],
	);
}
check(10, "Commerce selectors, alternatives, AND, exact names and universal", (l) => {
	const p = structuredClone(commerce);
	p.classifications.runtime = { values: { server: { include: [refund, provider] } } };
	p.constraints.push(
		{ ...rule, id: "all" },
		{
			...rule,
			from: {
				component: ["orders", "payments", "payments"],
				file: ["src/**", provider],
				classification: { layer: ["application"], runtime: "server" },
				kind: ["class", "function"],
				name: ["refund", "recordRefund"],
			},
			to: { name: "refund*" },
		},
	);
	const r = l.inspect(p, undefined, 0, false, { commerce: true });
	for (const [id, from, to] of [
		["payments-entry", 2, null],
		["orders-provider-calls", 2, 2],
		["orders-external-imports", 2, 0],
		["all", 9, 9],
		["rule", 1, 0],
	] as const) {
		selection(r, id, "from", from);
		if (to !== null) selection(r, id, "to", to);
	}
	assert.equal(r.selections.length, 9);
	issue(r, "EMPTY_SELECTION", "binding", "info", { constraint: "rule" });
});
check(10, "packages, inventory-only and uncertain candidates", (l) => {
	const p = {
		...minimal,
		constraints: [
			{ ...rule, from: { component: "app" }, to: { package: ["next", "next"] }, relationships: ["IMPORTS"] },
			{ ...rule, id: "files", from: { kind: "file" }, to: { package: "next/font" } },
		],
	};
	const r = l.inspect(p, graph([file, "other.ts"], { nodes: [{ kind: "package", id: "package:next", name: "next" }] }));
	selection(r, "rule", "from", 1, 1);
	selection(r, "rule", "to", 1);
	selection(r, "files", "from", 2);
	selection(r, "files", "to", 0);
});
for (const [kind, from, to] of [
	["IMPORTS", "function", "file"],
	["IMPORTS", "file", "method"],
	["CALLS", "file", "package"],
	["TESTS", "function", "function"],
	["TESTS", "file", "file"],
	["IMPLEMENTS", "function", "enum"],
	["EXTENDS", "variable", "class"],
])
	check(10, kind + " " + from + " to " + to, (l) => {
		invalid(
			l,
			{ ...minimal, constraints: [{ ...rule, from: { kind: from }, to: { kind: to }, relationships: [kind] }] },
			"semantics",
			"IMPOSSIBLE_ENDPOINTS",
		);
	});
check(10, "scope and interface require compatible endpoints", (l) => {
	for (const [scope, to] of [
		["external", { file: "**" }],
		["internal", { package: "next" }],
		["cross-component", { package: "next" }],
	]) {
		invalid(l, { ...commerce, constraints: [{ ...rule, scope, to }] }, "semantics", "IMPOSSIBLE_ENDPOINTS");
	}
	invalid(l, change("/constraints/0/from", { kind: "class" }, commerce), "semantics", "IMPOSSIBLE_ENDPOINTS");
});
check(10, "mixed allowlists, defaults, future owner", (l) => {
	const mixed = {
		...rule,
		type: "allow-only",
		scope: "all",
		to: { package: "next" },
		relationships: ["IMPORTS", "CALLS"],
	};
	const run = (constraint: Row) =>
		l.run({ ...minimal, components: { ...minimal.components, future: none }, constraints: [constraint] }).r;
	issue(run(mixed), "UNREACHABLE_RELATIONSHIP_TARGET", "semantics", "warning", { constraint: "rule" });
	const defaults = run({ ...mixed, relationships: undefined });
	assert.equal(defaults.diagnostics.filter((d: Row) => d.code === "UNREACHABLE_RELATIONSHIP_TARGET").length, 8);
	for (const c of [
		{ ...mixed, scope: "external" },
		{ ...mixed, type: "forbid" },
		{ ...rule, to: { component: "future" } },
	])
		assert.deepEqual(run(c).diagnostics, []);
});
const api = (p: Row, entry = file) => ({ ...p, interfaces: { api: { component: "app", entryPoints: [entry] } } });
const gap = { code: "TS6053", severity: "error", message: "File 'src/empty.ts' not found." };
const incomplete = graph(["src/ok.ts"], { diagnostics: [gap] });
const entries: [string, Row, Row, number, string, string?, string?][] = [
	["normalised", api(minimal, "./" + file), one, 0, "bound"],
	[
		"planned",
		api({ ...minimal, components: { app: none, other: minimal.components.app } }),
		graph(["src/ok.ts"]),
		0,
		"planned",
		"PLANNED_ENTRY_POINT",
		"info",
	],
	["missing", api(minimal), graph(["src/ok.ts"]), 1, "missing", "MISSING_ENTRY_POINT"],
	["uncertain", api(minimal), incomplete, 0, "undetermined", "UNCERTAIN_COVERAGE", "warning"],
	["excluded", api({ ...minimal, scope: { exclude: [file] } }), one, 1, "invalid", "INVALID_ENTRY_POINT"],
	["unassigned", api(unowned("ignore")), one, 1, "invalid", "INVALID_ENTRY_POINT"],
	["ambiguous", api(ambiguous), one, 1, "invalid", "INVALID_ENTRY_POINT"],
	[
		"wrong owner",
		api({ ...minimal, components: { app: none, b: minimal.components.app } }),
		one,
		1,
		"invalid",
		"INVALID_ENTRY_POINT",
	],
];
for (const [label, p, g, exit, state, code, severity] of entries)
	check(11, label, (l) => {
		const r = l.inspect(p, g, exit);
		assert.deepEqual(r.interfaces, [{ id: "api", component: "app", entryPoints: [{ file, state }] }]);
		if (code)
			issue(r, code, "binding", severity, {
				interface: "api",
				file,
				...(state === "undetermined" ? { coverageGap: true } : {}),
			});
	});
check(11, "no wildcards", (l) => {
	invalid(l, api(minimal, "src/*.ts"), "structure");
});
const badType = { files: { [file]: "const x: string = 1;" } };
const callback = { files: { [file]: "export function run(cb:()=>void){ cb(); }" } };
function diagnostic(l: Lab) {
	const { r, raw } = l.run(minimal, { args: ["-inspect"], ...badType });
	const origin = read(raw).diagnostics[0];
	assert.equal(origin.code, "TS2322");
	const d = r.diagnostics.find((d: Row) => d.code === "ANALYSER_DIAGNOSTIC");
	assert.deepEqual(d.origin, origin);
	assert.equal(d.stage, "analysis");
	assert.equal(d.file, file);
	assert.equal(d.line, 1);
	assert.equal(d.column, 7);
	assert.ok(!d.coverageGap);
}
check(6, "preserve compiler diagnostic", diagnostic);
check(12, "unrelated compiler diagnostic", diagnostic);
check(12, "invocation, parse, structure and semantics", (l) => {
	issue(l.run(undefined, { code: 2 }).r, "POLICY_NOT_FOUND", "invocation");
	invalid(l, "{", "parse", "INVALID_JSON");
	invalid(l, { ...minimal, version: 2 }, "structure", "UNSUPPORTED_VERSION", "/version");
	invalid(l, { ...minimal, version: "1" }, "structure", "INVALID_VALUE", "/version");
	invalid(l, change("/constraints/1/extra", true, commerce), "structure", "UNKNOWN_PROPERTY", "/constraints/1/extra");
	const d = invalid(
		l,
		change("/constraints/0/interface", "missing", commerce),
		"semantics",
		"UNKNOWN_REFERENCE",
		"/constraints/0/interface",
	);
	assert.equal(d.constraint, "payments-entry");
});
check(12, "analysis coverage, operational failure and empty component", (l) => {
	const r = l.inspect(minimal, incomplete);
	issue(r, "UNCERTAIN_COVERAGE", "binding", "warning", { coverageGap: true });
	assert.deepEqual(r.diagnostics.find((d: Row) => d.code === "ANALYSER_DIAGNOSTIC").origin, gap);
	issue(l.inspect(unowned("ignore"), one), "EMPTY_COMPONENT", "binding", "info");
	issue(l.run(minimal, { code: 4, response: "{}", args: ["-inspect"] }).r, "INVALID_OUTPUT", "analysis");
	issue(l.run(minimal, { code: 4, response: one, fail: true, args: ["-inspect"] }).r, "ANALYSIS_FAILED", "analysis");
});
check(12, "binding errors and independent warnings", (l) => {
	const r = l.inspect(
		{
			...ambiguous,
			classifications: { a: required, b: { values: { x: minimal.components.app, y: minimal.components.app } } },
		},
		one,
		1,
	);
	issue(r, "AMBIGUOUS_OWNER", "binding", "error", { file, candidates: ["app", "b", "z"] });
	issue(r, "CLASSIFICATION_CONFLICT", "binding", "error", { file, dimension: "b", candidates: ["x", "y"] });
	issue(r, "REQUIRED_VALUE_MISSING", "binding", "error", { file, dimension: "a" });
});
const matrix: [string, Row, Row | undefined, number, number, Row?][] = [
	["ignored", unowned("ignore"), one, 0, 0],
	["warning", unowned("warning"), one, 0, 0],
	["error", unowned("error"), one, 1, 1],
	["ambiguous", ambiguous, one, 1, 1],
	["missing classification", missing, one, 1, 1],
	["ignored owner blocks coverage", uncertain, one, 0, 3],
	["uncertain entry", api(minimal), incomplete, 0, 3],
	["zero governed", empty, one, 0, 3],
	["inventory gap", minimal, incomplete, 0, 3],
	["empty component", { ...minimal, components: { ...minimal.components, future: none } }, one, 0, 0],
	["optional", { ...minimal, classifications: { layer: optional } }, one, 0, 0],
	["type error", minimal, undefined, 0, 0, badType],
	["unresolved call", minimal, undefined, 0, 0, callback],
	["error before gap", { ...missing }, incomplete, 1, 1],
];
for (const [label, p, g, normal, strict, options] of matrix)
	for (const flag of [false, true])
		check(13, label + (flag ? " strict" : " ordinary"), (l) => {
			const { r, raw } = l.run(p, {
				...options,
				response: g,
				args: flag ? ["-inspect", "-strict"] : ["-inspect"],
				code: flag ? strict : normal,
			});
			if (label === "unresolved call") assert.ok(read(raw).unresolved.some((u: Row) => u.kind === "CALLS"));
			if (label === "type error") assert.ok(r.diagnostics.some((d: Row) => d.origin?.code === "TS2322"));
			if (label === "warning") issue(r, "UNASSIGNED_FILE", "binding", "warning", { file });
			if (label === "ignored owner blocks coverage")
				assert.ok(!r.diagnostics.some((d: Row) => d.code === "UNASSIGNED_FILE"));
			if (strict === 3 || label === "error before gap")
				assert.ok(r.diagnostics.some((d: Row) => d.coverageGap === true));
			if (label === "error before gap") issue(r, "REQUIRED_VALUE_MISSING", "binding");
		});
check(13, "strict entry readiness with disputed ownership and a binding error", (l) => {
	const p = api(ambiguous, "src/absent.ts");
	for (const strict of [false, true]) {
		const r = l.inspect(p, one, 1, strict);
		assert.deepEqual(r.interfaces[0].entryPoints, [{ file: "src/absent.ts", state: "undetermined" }]);
		issue(r, "AMBIGUOUS_OWNER", "binding");
		issue(r, "UNCERTAIN_COVERAGE", "binding", "warning", { interface: "api", coverageGap: true });
	}
});
check(13, "invalid arguments outrank invalid policy", (l) => {
	for (const args of [
		[],
		["-strict"],
		["-inspect", "-validate"],
		["-validate", "-strict"],
		["-inspect", "-strict", "-strict"],
		["-validate", "-validate"],
		["-inspect", "-unknown"],
		["-inspect", "file"],
	]) {
		const commands = args.filter((a) => a === "-inspect" || a === "-validate");
		const command = commands.length === 1 ? commands[0].slice(1) : null;
		issue(l.run("{", { args, command, code: 4 }).r, "INVALID_ARGUMENTS", "invocation");
	}
});
check(13, "single report, no inventory before binding", (l) => {
	assert.deepEqual(l.run(minimal).r, {
		command: "validate",
		reportVersion: 1,
		status: "success",
		specification: { path: "daggerwing.json", version: 1 },
		diagnostics: [],
	});
	for (const args of [["-validate"], ["-inspect"], ["-inspect", "-strict"]]) {
		issue(l.run("{", { args, code: 2 }).r, "INVALID_JSON", "parse");
		issue(l.run(undefined, { args, code: 2 }).r, "POLICY_NOT_FOUND", "invocation");
	}
	assert.deepEqual(l.inspect(minimal, one), minimalReport);
	issue(
		l.run(minimal, { args: ["-inspect", "-strict"], code: 4, response: one, fail: true }).r,
		"ANALYSIS_FAILED",
		"analysis",
	);
});
check(14, "generated local schema and Zod round trip", async (lab, build) => {
	const schema = read(join(build, "dist/daggerwing.schema.json"));
	assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
	const { policySchema } = await import(pathToFileURL(join(build, "dist/policy.js")).href);
	const editor = z.fromJSONSchema(schema);
	const differences = [];
	for (const { label, policy, valid } of examples) {
		const direct = policySchema.safeParse(structuredClone(policy)).success;
		const roundTrip = editor.safeParse(structuredClone(policy)).success;
		if (direct !== valid || roundTrip !== valid) differences.push({ label, valid, direct, roundTrip });
	}
	assert.deepEqual(differences, []);
	assert.ok(examples.some((e) => e.valid) && examples.some((e) => !e.valid));
	lab.verified++;
});
for (const cmd of ["-validate", "-inspect"])
	check(15, cmd + " offline repeat and reordering", (l) => {
		const p = { ...commerce, $schema: "https://example.invalid/never-fetch" };
		const opts = { args: [cmd], commerce: true };
		const first = l.run(p, opts);
		const second = l.run(p, { ...opts, again: true });
		assert.deepEqual(second.stdout, first.stdout);
		const reordered = structuredClone(p);
		reordered.components = Object.fromEntries(Object.entries(p.components).reverse());
		reordered.constraints.reverse();
		reordered.constraints[0].components.reverse();
		reordered.scope.include.reverse();
		const { r } = l.run(reordered, opts);
		// A diagnostic pointer follows its original constraint, even after reordering.
		function decisions(report: Row, policy: Row) {
			const copy = structuredClone(report);
			for (const d of copy.diagnostics)
				if (d.path)
					d.path = d.path.replace(
						/^\/constraints\/(\d+)/,
						(_: string, i: string) => "/constraints/" + policy.constraints[i].id,
					);
			return copy;
		}
		assert.deepEqual(decisions(r, reordered), decisions(first.r, p));
	});
check(15, "evidence order and duplicates", (l) => {
	const files = {
		...real.files,
		"src/a.ts": 'import {x} from "./b";\nimport {y} from "./b";\nexport const a=x+y;',
		"src/b.ts": "export const x=1,y=2;",
	};
	const p = { ...minimal, constraints: [{ ...rule, relationships: ["IMPORTS"] }] };
	const { raw, r } = l.run(p, { args: ["-inspect"], files });
	const g = read(raw);
	delete g.configPath;
	const edge = g.edges.find((e: Row) => e.evidence?.length > 1);
	assert.ok(edge, "fixture needs multiple occurrences on one edge");
	edge.evidence.reverse();
	g.edges.reverse();
	g.nodes.reverse();
	g.sourceFiles.reverse();
	assert.deepEqual(l.inspect(p, g, 0, false, { files }), r);
	edge.evidence.push(edge.evidence[0]);
	assert.deepEqual(l.inspect(p, g, 0, false, { files }), r);
});

check(2, "exact numeric version before rounding", (l) => {
	for (const version of ["1.0", "10e-1", "0.00100E+3"]) l.run(json.replace('"version":1', '"version":' + version));
	for (const version of ["1.00000000000000001", "0.99999999999999999", "100000000000000001e-17"]) {
		const text = json.replace('"version":1', '"\\u0076ersion":' + version);
		const { r } = l.run(text, { code: 2 });
		issue(r, "UNSUPPORTED_VERSION", "structure", "error", { path: "/version" });
		assert.equal(r.specification.version, null);
	}
});
const position = { file, line: 1, column: 1 };
const fileNode = { id: "file:" + file, kind: "file", file, name: file };
check(6, "standalone MDX evidence stays outside the compiler inventory", (l) => {
	const doc = "src/guide.mdx";
	const files = {
		[file]: "export default function B() {}",
		[doc]: 'import B from "./empty"\n\nexport const load = (name) => import(name)\n\n<B />',
	};
	const { r, raw } = l.run(minimal, { files, args: ["-inspect", "-strict"] });
	const graph = read(raw);
	assert.ok(graph.edges.some((e: Row) => e.kind === "IMPORTS" && e.evidence[0].file === doc));
	assert.ok(graph.unresolved.some((s: Row) => s.file === doc));
	assert.deepEqual(graph.sourceFiles, [file]);
	assert.deepEqual(r.files.map((f: Row) => f.file), [file]);
});
const external = { id: "external", kind: "file", file: "vendor/lib.ts", name: "lib.ts" };
const call = { ...position, kind: "CALLS", endLine: 1, endColumn: 4, reason: "no-local-target", destination: "unknown" };
const caller = { ...position, kind: "function", id: "caller", name: "run" };
check(6, "validate local implementation groups before trusting completeness", (l) => {
	const candidate = { ...position, id: caller.id };
	const group = {
		...position, from: caller.id, endLine: 1, endColumn: 4, basis: "value-binding",
		resolution: "resolved", exhaustive: true, candidates: [candidate],
	};
	const graphWith = (...groups: Row[]) => graph([file], {
		nodes: [caller], unresolved: [{ ...call, from: caller.id }], callImplementations: groups,
	});
	l.inspect(minimal, graphWith(group), 0, true);
	for (const change of [
		{ candidates: [] }, { candidates: [candidate, candidate] }, { candidates: [{ ...candidate, id: "absent" }] },
		{ candidates: [{ ...candidate, file: "other.ts" }] }, { candidates: [{ ...candidate, line: 9 }] },
		{ exhaustive: false }, { resolution: "partial" }, { resolution: "alternatives" },
		{ limitations: ["unknown-caller"] }, { endColumn: 1 }, { from: "absent" },
	]) {
		issue(l.inspect(minimal, graphWith({ ...group, ...change }), 4, true), "INVALID_OUTPUT", "analysis");
	}
	issue(l.inspect(minimal, graphWith(group, group), 4, true), "INVALID_OUTPUT", "analysis");
});
check(6, "global constructors and well-known symbols retain provider evidence", (l) => {
	const files = { [file]: 'export function first(s: string) { new TextDecoder(); return s[Symbol.iterator](); }',
		"tsconfig.json": { ...config, compilerOptions: { ...config.compilerOptions, lib: ["ES2022", "DOM"] } } };
	const { raw } = l.run(minimal, { files, args: ["-inspect", "-strict"] });
	const sites = read(raw).unresolved;
	assert.ok(sites.some((s: Row) => s.evidence?.global === "TextDecoder" && s.evidence.basis === "global-binding"));
	assert.ok(sites.some((s: Row) => s.evidence?.wellKnownSymbol === "iterator" && s.destination === "standard-library"));
});
function importGraph(from: typeof fileNode, to: typeof fileNode, site = from.file) {
	const evidence = [{ ...position, file: site, import: { kind: "runtime", resolution: "typescript", specifier: to.file } }];
	return { nodes: [from, to], edges: [{ from: from.id, to: to.id, kind: "IMPORTS", evidence }] };
}
check(6, "external import target", (l) => {
	const r = l.inspect(minimal, graph([file], importGraph(fileNode, external)), 0, true);
	assert.deepEqual(r.files.map((f: Row) => f.file), [file]);
});
check(6, "unresolved caller belongs to its source", (l) => {
	const extra = { nodes: [caller], unresolved: [{ ...call, from: caller.id }] };
	l.inspect(minimal, graph([file, external.file], extra), 0, true);
	const mismatched = { ...extra, unresolved: [{ ...call, from: caller.id, file: external.file }] };
	issue(l.inspect(minimal, graph([file, external.file], mismatched), 4, true), "INVALID_OUTPUT", "analysis");
});
for (const [label, extra] of [
	["import origin outside inventory", importGraph(external, fileNode)],
	["unlisted import origin with inventoried evidence", importGraph(external, fileNode, file)],
	["import evidence outside inventory", importGraph(fileNode, external, external.file)],
	["unresolved source outside inventory", { unresolved: [{ ...call, file: external.file }] }],
	["unknown unresolved caller", { unresolved: [{ ...call, from: "missing" }] }],
	[
		"declaration outside inventory",
		{ nodes: [{ ...position, id: "opaque", file: "src/lost.ts", kind: "function", name: "lost" }] },
	],
	["invalid unresolved kind", { unresolved: [{ ...position, kind: "WRITES", reason: "bogus" }] }],
	[
		"invalid unresolved reason",
		{ unresolved: [{ ...call, reason: "bogus" }] },
	],
	["missing call destination", { unresolved: [{ ...call, destination: undefined }] }],
	["invalid call destination", { unresolved: [{ ...call, destination: "external" }] }],
	["invalid call basis", { unresolved: [{ ...call, evidence: { basis: "guessed" } }] }],
	["invalid call declaration", { unresolved: [{ ...call, evidence: {
		basis: "value-binding", declaration: { ...position, line: 0 },
	} }] }],
	["invalid call signature origin", { unresolved: [{ ...call, evidence: {
		basis: "parameter", signature: { ...position, kind: "FunctionType", origin: "dynamic" },
	} }] }],
	[
		"missing import metadata",
		{ nodes: [fileNode], edges: [{ from: fileNode.id, to: fileNode.id, kind: "IMPORTS", evidence: [position] }] },
	],
] as const)
	check(6, label, (l) => {
		issue(l.inspect(minimal, graph([file], extra), 4, true), "INVALID_OUTPUT", "analysis");
	});
for (const kind of ["interface", "type-alias"])
	check(10, "non-executable caller " + kind, (l) => {
		const caller = (kind: string) => ({
			...minimal,
			constraints: [{ ...rule, relationships: ["CALLS"], from: { kind }, to: { kind: "function" } }],
		});
		l.run(caller("method"));
		invalid(l, caller(kind), "semantics", "IMPOSSIBLE_ENDPOINTS");
	});
check(10, "unverified import target", (l) => {
	const policy = { ...minimal, constraints: [{ ...rule, relationships: ["IMPORTS"], to: { file: "src/unknown" } }] };
	const files = { [file]: 'import "./unknown";' };
	const { r, raw } = l.run(policy, { files, args: ["-inspect", "-strict"] });
	assert.ok(read(raw).unresolved.some((u: Row) => u.reason === "relative-path"));
	selection(r, "rule", "to", 0, 1);
	const verified = l.inspect(
		{ ...policy, constraints: [{ ...policy.constraints[0], to: { file: "src/unknown.ts" } }] },
		undefined,
		0,
		true,
		{ files: { ...files, "src/unknown.ts": "export {};" } },
	);
	selection(verified, "rule", "to", 1);
});
for (const strict of [false, true])
	check(13, "bounded inventory gap " + strict, (l) => {
		const files = { [file]: '/// <reference path="../excluded/missing.d.ts" />\nexport {};' };
		const policy = { ...minimal, scope: { include: ["src/**"] } };
		const r = l.inspect(api(policy, "src/index.ts"), undefined, 1, strict, { files });
		issue(r, "MISSING_ENTRY_POINT", "binding", "error", { file: "src/index.ts" });
		assert.ok(r.diagnostics.some((d: Row) => d.origin?.code === "TS6053"));
		assert.ok(!r.diagnostics.some((d: Row) => d.coverageGap));
		l.inspect(policy, undefined, 0, strict, { files });
	});
