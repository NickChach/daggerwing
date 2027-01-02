import { expect, test } from "vitest";
import { run } from "../src/application.ts";
import type { Graph } from "../src/model.ts";

const all = { all: true };
const imports = { type: "forbid", from: all, to: all, relationships: ["IMPORTS"] };
const cycle = { id: "cycles", type: "acyclic" };
const components = { a: { include: ["a.ts"] }, b: { include: ["b.ts"] }, c: { include: ["c.ts"] } };
const files = ["a.ts", "b.ts", "c.ts"];
const graph: Graph = {
	configPath: "tsconfig.json",
	sourceFiles: files,
	nodes: files.map((file) => ({ id: file, file, name: file, kind: "file" })),
	edges: [],
	unresolved: [],
};
function check(constraints: unknown[], data: Partial<Graph>, owners = components, classifications?: unknown) {
	const bytes = Buffer.from(JSON.stringify({ version: 1, components: owners, constraints, classifications }));
	const { output } = run({
		command: "check", root: "/project", strict: true, bytes,
		analyse: () => ({ ...graph, ...data }),
	});
	const report = JSON.parse(output);
	expect(report.command).toBe("check");
	expect(report.results).toHaveLength(constraints.length);
	return report;
}
function edge(from: string, to: string, line = 1): Graph["edges"][number] {
	return {
		from, to, kind: "IMPORTS",
		evidence: [{ file: from, line, column: 8, import: { kind: "side-effect", resolution: "typescript", specifier: to } }],
	};
}
const computed = {
	kind: "IMPORTS", file: "a.ts", line: 2, column: 3, importKind: "dynamic", reason: "computed-specifier",
} as const;

test("unresolved imports can close only possible cycles and never create confirmed findings", () => {
	const unresolved = [computed];
	const open = check([cycle], { unresolved, edges: [edge("a.ts", "b.ts")] });
	expect(open.status).toBe("success");
	const possible = check([cycle], { unresolved, edges: [edge("b.ts", "a.ts")] });
	expect(possible.status).toBe("indeterminate");
	expect(possible.findings).toEqual([]);
	expect(possible.results[0].unresolved).toEqual(unresolved);
});

test("the same unassigned file cannot supply both directions of a component cycle", () => {
	const owners = { ...components, c: { include: ["future/**"] } };
	const incoming = [edge("a.ts", "c.ts"), edge("b.ts", "c.ts")];
	const open = check([cycle], { edges: incoming }, owners);
	expect(open.results[0]).toMatchObject({ status: "satisfied", coverage: "complete" });
	const possible = check([cycle], { edges: [...incoming, edge("c.ts", "a.ts")] }, owners);
	expect(possible.results[0]).toMatchObject({ status: "indeterminate", coverage: "partial" });
	expect(possible.findings).toEqual([]);
});

test("a cycle through two unassigned files requires separate return evidence", () => {
	const owners = { ...components, b: { include: ["future/b/**"] }, c: { include: ["future/c/**"] } };
	const forward = edge("b.ts", "c.ts");
	const open = check([cycle], { edges: [forward] }, owners);
	expect(open.results[0].coverage).toBe("complete");
	const possible = check([cycle], { edges: [forward, edge("c.ts", "b.ts")] }, owners);
	expect(possible.results[0].status).toBe("indeterminate");
	expect(possible.findings).toEqual([]);
});

test("witness picks a shorter path before a lexicographically earlier path", () => {
	const edges = [edge("a.ts", "b.ts"), edge("b.ts", "c.ts"), edge("c.ts", "a.ts"), edge("a.ts", "c.ts")];
	const r = check([cycle], { edges });
	expect(r.findings).toHaveLength(1);
	expect(r.findings[0].witness).toMatchObject([{ from: "a", to: "c" }, { from: "c", to: "a" }]);
});

test("an unknown package identity affects only restrictions that can reject a package", () => {
	const r = check([
		{ ...imports, id: "external", scope: "external", type: "allow-only", to: { package: "zod" } },
		{ ...imports, id: "internal", scope: "internal" },
		{ ...imports, id: "local", to: { file: "b.ts" } },
	], { unresolved: [{ ...computed, reason: "unknown-package" }] });
	expect(r.results).toMatchObject([
		{ status: "indeterminate" }, { status: "satisfied" }, { status: "satisfied" },
	]);
});

test("an allowlist covering every other declared owner cannot reject a computed cross-component import", () => {
	const rule = { ...imports, id: "allowed", scope: "cross-component", type: "allow-only", to: { component: ["b", "c"] } };
	const r = check([rule], { unresolved: [computed] });
	expect(r.status).toBe("success");
	expect(r.results[0].status).toBe("satisfied");
});

test("parse failures block strict checks only for affected sources, unlike type errors", () => {
	const rules = ["a", "b"].map((id) => ({ ...imports, id, from: { component: id } }));
	const diagnostic = { code: "TS1010", severity: "error", file: "a.ts", message: "'*/' expected." } as const;
	const r = check([...rules, cycle], { diagnostics: [diagnostic] });
	expect(r.status).toBe("indeterminate");
	expect(r.results).toMatchObject([
		{ status: "indeterminate", coverage: "partial" },
		{ status: "satisfied", coverage: "complete" },
		{ status: "indeterminate", coverage: "partial" },
	]);
	expect(r.diagnostics[0].origin).toEqual(diagnostic);
	const typeError = { ...diagnostic, code: "TS2322", message: "Type 'string' is not assignable to type 'number'." };
	expect(check(rules, { diagnostics: [typeError] }).status).toBe("success");
});

test("missing sources affect only classifications their paths could match", () => {
	const classifications = { layer: { values: {
		domain: { include: ["*.ts"], exclude: ["b-*.ts"] },
		service: { include: ["b-*.ts"] },
	} } };
	const rules = ["domain", "service"].map((id) => ({ ...imports, id, from: { classification: { layer: id } } }));
	const diagnostic = { code: "TS6053", severity: "error", message: "File 'b-missing.ts' not found." } as const;
	const r = check(rules, { diagnostics: [diagnostic] }, components, classifications);
	expect(r.status).toBe("indeterminate");
	expect(r.results).toMatchObject([
		{ constraint: "domain", status: "satisfied", coverage: "complete" },
		{ constraint: "service", status: "indeterminate", coverage: "partial" },
	]);
});

test("colliding source paths retain both unresolved imports at identical coordinates", () => {
	const alias = { id: "alias", kind: "file", file: "./a.ts", name: "./a.ts" } as const;
	const first = { ...computed, from: "a.ts" };
	const second = { ...computed, file: alias.file, from: alias.id };
	const r = check([{ ...imports, id: "direct", from: { file: "a.ts" } }], {
		sourceFiles: [...files, alias.file], nodes: [...graph.nodes, alias], unresolved: [first, second, first],
	});
	expect(r.status).toBe("failed");
	expect(r.diagnostics).toContainEqual(expect.objectContaining({ code: "PATH_COLLISION" }));
	expect(r.results[0].unresolved).toHaveLength(2);
	expect(r.results[0].unresolved).toEqual(expect.arrayContaining([first, { ...second, file: "a.ts" }]));
});

test("a missing mapped region affects its own component while retaining the analyser diagnostic", () => {
	const diagnostic = { code: "MISSING_SOURCE_MAPPING", severity: "warning", file: "a.ts", message: "Missing region" } as const;
	const r = check(["a", "b"].map((id) => ({ ...imports, id, from: { component: id } })), { diagnostics: [diagnostic] });
	expect(r.status).toBe("indeterminate");
	expect(r.results).toMatchObject([{ status: "indeterminate" }, { status: "satisfied" }]);
	expect(r.diagnostics[0].origin).toEqual(diagnostic);
});

test("one disputed file cannot be its own cross-component destination", () => {
	const owners = { ...components, b: { include: ["a.ts", "b.ts"] } };
	const rule = { ...imports, id: "cross", scope: "cross-component" };
	const r = check([rule], { edges: [edge("a.ts", "a.ts")] }, owners);
	expect(r.status).toBe("failed");
	expect(r.results[0].status).toBe("satisfied");
	expect(r.findings).toEqual([]);
});

test("nested projects rebase evidence locations without rewriting endpoint IDs", () => {
	const file = "../a.ts";
	const r = check([{ ...imports, id: "direct" }], {
		configPath: "config/tsconfig.json", sourceFiles: [file],
		nodes: [{ id: file, file, name: file, kind: "file" }], edges: [edge(file, file)],
	});
	expect(r.findings[0]).toMatchObject({ source: { id: file, file: "a.ts" }, evidence: [{ file: "a.ts" }] });
});

test("an unresolved callback can close a component cycle only through a callable destination", () => {
	const unresolved = [{
		kind: "CALLS", reason: "no-local-target", destination: "dynamic", file: "a.ts", line: 2, column: 1, endLine: 2, endColumn: 4,
	}] as const;
	const data = { edges: [edge("b.ts", "a.ts")], unresolved: [...unresolved] };
	expect(check([cycle], data).status).toBe("success");
	const nodes = [...graph.nodes, { id: "run", name: "run", kind: "function" as const, file: "b.ts" }];
	const possible = check([cycle], { ...data, nodes });
	expect(possible.status).toBe("indeterminate");
	expect(possible.findings).toEqual([]);
});

test("direct and cycle checks distinguish injected contracts from missing local implementations", () => {
	const signature = { origin: "project-local", file: "a.ts", line: 1, column: 1, kind: "CallSignature" } as const;
	const member = { ...signature, kind: "MethodSignature" };
	const injected = {
		kind: "CALLS", destination: "dynamic", reason: "no-local-target",
		file: "a.ts", line: 3, column: 1, endLine: 3, endColumn: 7,
		evidence: { basis: "ambiguous-receiver", signature, signatureCandidates: [member] },
	} satisfies NonNullable<Graph["unresolved"]>[number];
	const rule = { ...imports, id: "direct", relationships: ["CALLS"], to: { component: "b" } };
	function evaluate(site: NonNullable<Graph["unresolved"]>[number]) {
		return check([rule, cycle], {
			nodes: [...graph.nodes, { id: "fn", file: "b.ts", name: "target", kind: "function" }],
			edges: [edge("b.ts", "a.ts")], unresolved: [site],
		});
	}
	expect(evaluate(injected).status).toBe("success");
	for (const site of [
		{ ...injected, reason: "unsupported-scope" },
		{ ...injected, destination: "unknown" as const },
		{ ...injected, evidence: { ...injected.evidence, signature: { ...signature, kind: "MethodDeclaration" } } },
		{ ...injected, evidence: { ...injected.evidence, signatureCandidates: [{ ...member, kind: "ArrowFunction" }] } },
	]) {
		const result = evaluate(site);
		expect(result.status).toBe("indeterminate");
		expect(result.findings).toEqual([]);
		for (const rule of result.results) expect(rule.unresolved).toEqual([site]);
	}
});

test("a local declaration bounds direct and cycle uncertainty even without an indexed callable", () => {
	const call = {
		kind: "CALLS", destination: "project-local", reason: "unsupported-scope",
		file: "a.ts", line: 1, column: 1, endLine: 1, endColumn: 4,
	} as const;
	const local = (file: string) => ({
		...call, evidence: { basis: "unindexed-declaration" as const, declaration: { file, line: 2, column: 3 } },
	});
	const rule = { ...imports, id: "direct", from: { component: "a" }, to: { component: "b" }, relationships: ["CALLS"] };
	const data = { edges: [edge("b.ts", "a.ts")] };
	for (const file of ["a.ts", "c.ts"]) {
		const r = check([rule, cycle], { ...data, unresolved: [local(file)] });
		expect(r.results.map((v: { coverage: string }) => v.coverage)).toEqual(["complete", "complete"]);
	}
	const r = check([rule, cycle], { ...data, unresolved: [local("b.ts")] });
	expect(r.findings).toEqual([]);
	for (const result of r.results) {
		expect(result).toMatchObject({ status: "indeterminate", unresolved: [local("b.ts")] });
	}
	const unlocated = check([rule, cycle], { ...data, unresolved: [call] });
	for (const result of unlocated.results) expect(result.status).toBe("indeterminate");
});

test("an absent declaration retains its rebased path without acquiring a component", () => {
	const rule = { ...imports, relationships: ["CALLS"], from: { component: "a" } };
	const r = check([
		{ ...rule, id: "file", to: { file: "b.ts", kind: "function" } },
		{ ...rule, id: "owner", to: { component: "b", kind: "function" } },
	], {
		configPath: "config/tsconfig.json", sourceFiles: ["../a.ts"], nodes: [],
		unresolved: [{
			kind: "CALLS", destination: "project-local", reason: "no-local-target",
			file: "../a.ts", line: 2, column: 1, endLine: 2, endColumn: 4,
			evidence: { basis: "unindexed-declaration", declaration: { file: "../b.ts", line: 1, column: 1 } },
		}],
	});
	expect(r.results).toMatchObject([
		{ constraint: "file", status: "indeterminate", unresolved: [
			{ file: "a.ts", evidence: { declaration: { file: "b.ts" } } },
		] },
		{ constraint: "owner", status: "satisfied", coverage: "complete" },
	]);
	expect(r.findings).toEqual([]);
});

test("a parse gap can hide a named callable only in a matching layer", () => {
	const classifications = { layer: { values: {
		service: { include: ["b.ts"] }, domain: { include: ["c.ts"] },
	} } };
	const rules = ["domain", "service"].map(id => ({
		...imports, id, relationships: ["CALLS"], from: { component: "a" },
		to: { classification: { layer: id }, kind: "function", name: "refund" },
	}));
	const r = check(rules, {
		diagnostics: [{ code: "TS1005", file: "b.ts", severity: "error", message: "Missing token" }],
		unresolved: [{
			kind: "CALLS", destination: "dynamic", reason: "no-local-target",
			file: "a.ts", line: 2, column: 1, endLine: 2, endColumn: 4,
		}],
	}, components, classifications);
	expect(r.results).toMatchObject([
		{ constraint: "domain", status: "satisfied", coverage: "complete" },
		{ constraint: "service", status: "indeterminate", coverage: "partial" },
	]);
	expect(r.diagnostics.filter((d: { code: string }) => d.code === "EMPTY_SELECTION"))
		.toMatchObject([{ constraint: "domain" }]);
});

test("only project-relative signature paths are rebased, and signatures never select a runtime target", () => {
	const signature = { origin: "project-local", file: "../a.ts", kind: "FunctionType", line: 1, column: 1 } as const;
	const library = { ...signature, origin: "standard-library", file: "lib.es5.d.ts" } as const;
	const site = {
		kind: "CALLS", destination: "dynamic", reason: "no-local-target",
		file: "../a.ts", line: 3, column: 1, endLine: 3, endColumn: 4,
	} as const;
	const r = check([{ ...imports, id: "direct", relationships: ["CALLS"], to: { component: "b" } }], {
		configPath: "config/tsconfig.json", sourceFiles: ["../a.ts", "../b.ts"],
		nodes: [{ id: "fn", file: "../b.ts", kind: "function", name: "target" }],
		unresolved: [{ ...site, evidence: { basis: "ambiguous-binding", signatureCandidates: [signature, library] } }],
	});
	expect(r.results[0].unresolved[0]).toMatchObject({
		file: "a.ts", destination: "dynamic", evidence: { signatureCandidates: [{ ...signature, file: "a.ts" }, library] },
	});
});

test("top-level chained calls match the full range and preserve confirmed binding evidence", () => {
	const from = "file:../a.ts";
	const source = { file: "../a.ts", line: 4, column: 1 };
	const call = {
		...source, kind: "CALLS", reason: "no-local-target", destination: "dynamic", endLine: 4,
	} as const;
	const group = { ...source, from, basis: "conditional", endLine: 4, exhaustive: true, resolution: "resolved" } as const;
	const local = { id: "local", file: "../a.ts", line: 1, column: 1 };
	const other = { id: "other", file: "../b.ts", line: 2, column: 1 };
	const data: Graph = {
		configPath: "config/tsconfig.json", sourceFiles: ["../a.ts", "../b.ts"],
		nodes: [
			{ id: from, kind: "file", file: source.file, name: source.file },
			{ ...local, kind: "function", name: "local" },
			{ ...other, kind: "function", name: "other" },
			{ id: "binding", kind: "variable", file: "../b.ts", name: "binding" },
		],
		unresolved: [{ ...call, endColumn: 4 }, { ...call, endColumn: 6 }],
		callImplementations: [
			{ ...group, endColumn: 6, candidates: [other] },
			{ ...group, endColumn: 4, candidates: [local] },
		],
		edges: [{ from, to: "binding", kind: "CALLS", evidence: [{ ...source, line: 7 }] }],
	};
	const rule = { ...imports, id: "local-only", type: "allow-only", scope: "all", relationships: ["CALLS"], to: { component: "a" } };
	const r = check([rule], data);
	expect(r.results[0]).toMatchObject({ status: "violated", coverage: "partial" });
	expect(r.results[0].unresolved).toHaveLength(1);
	expect(r.results[0].unresolved[0]).toMatchObject({
		file: "a.ts", endColumn: 6, implementation: { candidates: [{ ...other, file: "b.ts" }] },
	});
	expect(r.findings).toHaveLength(1);
	expect(r.findings[0].target.id).toBe("binding");
});

test("separate cyclic groups each have a witness and exclude the one-way link between them", () => {
	const owners = { ...components, d: { include: ["d.ts"] } };
	const edges = [
		edge("a.ts", "b.ts"), edge("b.ts", "a.ts"), edge("b.ts", "c.ts"),
		edge("c.ts", "d.ts"), edge("d.ts", "c.ts"),
	];
	const r = check([cycle], {
		sourceFiles: [...files, "d.ts"],
		nodes: [...graph.nodes, { id: "d.ts", file: "d.ts", name: "d.ts", kind: "file" }],
		edges,
	}, owners);
	expect(r.findings).toMatchObject([
		{ members: ["a", "b"], witness: [{ from: "a", to: "b" }, { from: "b", to: "a" }] },
		{ members: ["c", "d"], witness: [{ from: "c", to: "d" }, { from: "d", to: "c" }] },
	]);
	for (const finding of r.findings) expect(finding.edges).toHaveLength(2);
});

test("conflicting local declarations at one call retain only the relevant alternative per rule", () => {
	const local = (file: string) => ({
		kind: "CALLS", destination: "project-local", reason: "no-local-target",
		file: "a.ts", line: 1, column: 1, endLine: 1, endColumn: 4,
		evidence: { basis: "unindexed-declaration", declaration: { file, line: 2, column: 3 } },
	} as const);
	const rules = ["b", "c"].map(component => ({
		...imports, id: component, relationships: ["CALLS"], to: { component },
	}));
	const b = local("b.ts"), c = local("c.ts");
	const evaluate = (unresolved: Graph["unresolved"]) =>
		check([...rules, cycle], { unresolved, edges: [edge("b.ts", "a.ts")] });
	const result = evaluate([b, c, b]);
	expect(result).toEqual(evaluate([c, b, b]));
	expect(result.status).toBe("indeterminate");
	expect(result.findings).toEqual([]);
	expect(result.results.map((r: { unresolved: unknown[] }) => r.unresolved)).toEqual([[b], [c], [b]]);
});

function functionCall(target: string): Partial<Graph> {
	return {
		sourceFiles: [...new Set(["shared.ts", target])],
		nodes: [
			{ id: "f", name: "f", kind: "function", file: "shared.ts" },
			{ id: "g", name: "g", kind: "function", file: target },
		],
		edges: [{ from: "f", to: "g", kind: "CALLS", evidence: [{ file: "shared.ts", line: 2, column: 2 }] }],
	};
}

test("a call within one unassigned file cannot cross a component boundary", () => {
	const rule = { ...imports, id: "cross", scope: "cross-component", relationships: ["CALLS"] };
	const same = check([rule], functionCall("shared.ts"));
	expect(same.status).toBe("success");
	expect(same.results[0]).toMatchObject({ status: "satisfied", coverage: "complete" });
	const separate = check([rule], functionCall("other.ts"));
	expect(separate.results[0]).toMatchObject({ status: "indeterminate", coverage: "partial" });
});

test("same-file selectors use one owner while different files can choose different candidates", () => {
	const ambiguous = { ...components, a: { include: ["*.ts"] }, b: { include: ["*.ts"] } };
	const rule = { ...imports, id: "ab", relationships: ["CALLS"], from: { component: "a" }, to: { component: "b" } };
	const rules = [
		rule,
		{ ...rule, id: "allow", type: "allow-only", scope: "all", to: { component: "a" } },
		{ ...rule, id: "overlap", to: { component: "a" } },
	];
	for (const owners of [components, ambiguous]) {
		const same = check(rules, functionCall("shared.ts"), owners);
		expect(same.results).toMatchObject([
			{ constraint: "ab", status: "satisfied", coverage: "complete" },
			{ constraint: "allow", status: "satisfied", coverage: "complete" },
			{ constraint: "overlap", status: "indeterminate", coverage: "partial" },
		]);
		if (owners === ambiguous) {
			expect(same.status).toBe("failed");
			expect(same.diagnostics).toContainEqual(expect.objectContaining({ code: "AMBIGUOUS_OWNER", file: "shared.ts" }));
		}
		const separate = check([rule], functionCall("other.ts"), owners);
		expect(separate.results[0]).toMatchObject({ status: "indeterminate", coverage: "partial" });
	}
});
