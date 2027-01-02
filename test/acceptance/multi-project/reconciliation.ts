import assert from "node:assert/strict";
import { test } from "node:test";
import { evidence } from "../../../src/conformance/evidence.ts";
import { inspect } from "../../../src/mapping.ts";
import type { Graph } from "../../../src/model.ts";
import { policySchema } from "../../../src/policy.ts";
import { evaluate, report, site } from "../conformance.ts";
import { issue, type Lab, type Row } from "../harness.ts";
import { call, cycle, dependency, importPolicy, inventory, unknown } from "./fixtures.ts";

const forward = dependency("a.ts", "b.ts");
const reverse = dependency("b.ts", "a.ts");
const files = ["a.ts", "b.ts"];
const guess = { ...unknown, reason: "relative-path", specifier: "./b.ts", from: "a.ts" };
const fallback = structuredClone(forward);
fallback.evidence[0].import.resolution = "relative-path";

function imports() {
	return {
		...inventory(files), edges: [fallback, reverse],
		unresolved: [guess, { ...guess }],
	};
}

async function duplicates(lab: Lab) {
	await test("MP-89 one uncertain import despite repeated observations and a fallback", () => {
		const check = (response: Row) => {
			const { r } = evaluate(lab, importPolicy, { response, strict: true, code: 3 },
				{ direct: "indeterminate", cycles: "indeterminate" });
			for (const result of r.results) assert.deepEqual(result.unresolved, [guess]);
			return r;
		};
		const graph = imports();
		const single = check({ ...graph, unresolved: [guess], edges: [reverse] });
		assert.deepEqual(check(graph), single);
		assert.deepEqual(check({ ...graph, edges: graph.edges.toReversed() }), single);
	});

	await test("MP-89 preserve both raw copies and the fallback behind one occurrence", () => {
		const root = "/fixture";
		const graph = { ...imports(), configPath: "tsconfig.json" } as Graph;
		const bindings = inspect(policySchema.parse(importPolicy), root, graph.configPath, graph, []);
		const index = evidence(root, graph, bindings);
		assert.equal(index.unresolved.length, 1);
		assert.deepEqual(index.occurrences.map(o => [o.source.id, o.target.id]), [["b.ts", "a.ts"]]);
		// Internal provenance is independent of the version 1 report's single site.
		const occurrence: Row = index.unresolved[0];
		assert.deepEqual(occurrence.observations?.unresolved, [guess, guess]);
		assert.deepEqual(occurrence.observations?.fallbackEdges, [fallback]);
	});

	for (const form of ["repeated site", "repeated edge"]) {
		await test("MP-55 count a " + form + " once and preserve separate positions", () => {
			const second = { ...forward.evidence[0], line: 2 };
			const check = (edges: Row[]) => evaluate(lab, importPolicy, {
				response: { ...inventory(files), edges: [...edges, reverse] }, strict: true, code: 1,
			}, { direct: [site("a.ts", 1, 8), site("a.ts", 2, 8)], cycles: "cycle" }).r;
			const distinct = { ...forward, evidence: [...forward.evidence, second] };
			const reference = check([distinct]);
			const records = form === "repeated site"
				? [{ ...forward, evidence: [second, ...forward.evidence, second] }]
				: [forward, distinct];
			const first = check(records);
			assert.deepEqual(first, reference);
			assert.deepEqual(check(form === "repeated site"
				? [{ ...forward, evidence: [...forward.evidence, second, second] }]
				: [distinct, forward]), first);
		});
	}
}

const callRules = {
	...importPolicy,
	constraints: [
		{ ...cycle, relationships: ["CALLS", "IMPORTS"] },
		{ id: "direct", type: "forbid", from: { component: "a" }, to: { component: "b" }, relationships: ["CALLS"] },
	],
};

function calls() {
	const graph = inventory(files);
	const local = { id: "local", file: "a.ts", line: 6, column: 1 };
	const other = { ...local, id: "other", line: 7 };
	const remote = { ...local, id: "remote", file: "b.ts" };
	for (const candidate of [local, other, remote]) {
		graph.nodes.push({ ...candidate, kind: "function", name: candidate.id });
	}
	const ranges = [2, 3].map(line => ({ file: "a.ts", line, column: 3, endLine: line, endColumn: 7 }));
	const diagnostics = ["first", "second"].map(message => ({
		code: "TS2322", severity: "error", file: "a.ts", line: 8, column: 1, message,
	}));
	return {
		...graph, edges: [reverse], diagnostics,
		unresolved: ranges.map(range => ({ ...call, ...range })),
		callImplementations: ranges.map((range, i) => ({
			...range, basis: "conditional", resolution: "alternatives", exhaustive: true,
			candidates: i === 0 ? [local, remote] : [local, other],
		})),
	};
}

async function identities(lab: Lab) {
	function invalid(response: Row) {
		const { r } = report(lab, callRules, { response, strict: true, code: 4 });
		issue(r, "INVALID_OUTPUT", "analysis");
	}

	await test("MP-90 implicit and explicit file callers cannot both supply a group", () => {
		const graph = calls();
		const [remote, local] = graph.callImplementations;
		const explicit = { ...local, from: "a.ts", candidates: remote.candidates };
		const response = { ...graph, unresolved: [graph.unresolved[1]] };
		evaluate(lab, callRules, { response: { ...response, callImplementations: [local] }, strict: true },
			{ direct: "satisfied", cycles: "satisfied" });
		evaluate(lab, callRules, { response: { ...response, callImplementations: [explicit] }, strict: true, code: 3 },
			{ direct: "indeterminate", cycles: "indeterminate" });
		for (const groups of [[local, explicit], [explicit, local]]) invalid({ ...response, callImplementations: groups });
	});

	await test("MP-90 declaration callers at one range keep their own candidate bounds", () => {
		const graph = calls();
		const [remote, local] = graph.callImplementations;
		const response = {
			...graph,
			unresolved: ["local", "other"].map(from => ({ ...graph.unresolved[1], from })),
			callImplementations: [{ ...local, from: "local" }, { ...local, from: "other", candidates: remote.candidates }],
		};
		const { r } = evaluate(lab, callRules, { response, strict: true, code: 3 },
			{ direct: "indeterminate", cycles: "indeterminate" });
		for (const result of r.results) assert.deepEqual(result.unresolved.map((s: Row) => s.from), ["other"]);
	});

	await test("MP-55 reject competing file node identities in either order", () => {
		const graph = calls();
		const nodes = [...graph.nodes, { ...graph.nodes[0], id: "another-file-id" }];
		invalid({ ...graph, nodes });
		invalid({ ...graph, nodes: nodes.toReversed() });
	});

	await test("MP-89 one unambiguous import caller enriches the site in either order", () => {
		const graph = imports();
		const bare = { ...guess, from: undefined };
		const caller = { ...guess, from: "loader" };
		graph.nodes.push({ id: "loader", kind: "function", name: "load", file: "a.ts" });
		for (const records of [[bare, caller], [caller, bare]]) {
			const response = { ...graph, unresolved: records };
			const { r } = evaluate(lab, importPolicy, { response, strict: true, code: 3 },
				{ direct: "indeterminate", cycles: "indeterminate" });
			for (const result of r.results) assert.deepEqual(result.unresolved, [caller]);
			const root = "/fixture";
			const input = { ...response, configPath: "tsconfig.json" } as Graph;
			const bindings = inspect(policySchema.parse(importPolicy), root, input.configPath, input, []);
			const index = evidence(root, input, bindings);
			assert.equal(index.unresolved.length, 1);
			assert.deepEqual(index.unresolved[0].observations.unresolved, records);
		}
	});

	await test("MP-89 conflicting import callers stay distinct", () => {
		const graph = imports();
		const records = ["one", "two"].map(from => ({ ...guess, from }));
		for (const { from } of records) graph.nodes.push({ id: from, name: from, kind: "function", file: "a.ts" });
		const { r } = evaluate(lab, importPolicy, {
			response: { ...graph, unresolved: records.toReversed() }, strict: true, code: 3,
		}, { direct: "indeterminate", cycles: "indeterminate" });
		for (const result of r.results) assert.deepEqual(result.unresolved, records);
	});

	await test("MP-55 confirmed calls with the same start retain distinct ends", () => {
		const graph = calls();
		const start = { file: "a.ts", line: 1, column: 1 };
		const ranges = [{ endLine: 1, endColumn: 4 }, { endLine: 1, endColumn: 6 }, { endLine: 2, endColumn: 4 }];
		function check(ends: typeof ranges) {
			const edge = { from: "a.ts", to: "remote", kind: "CALLS", evidence: ends.map(end => ({ ...start, ...end })) };
			const response = { ...graph, unresolved: [], callImplementations: [], edges: [reverse, edge] };
			const { r } = evaluate(lab, callRules, { response, strict: true, code: 1 },
				{ direct: ranges.map(() => site("a.ts", 1, 1, "CALLS")), cycles: "cycle" });
			const cycle = r.findings.find((f: Row) => f.constraint === "cycles");
			const direct = r.findings.filter((f: Row) => f.constraint === "direct").flatMap((f: Row) => f.evidence);
			assert.deepEqual(direct.map(({ endLine, endColumn }: Row) => ({ endLine, endColumn })), ranges);
			assert.deepEqual(cycle.edges[0].evidence, direct);
			assert.deepEqual(cycle.witness[0].evidence, [direct[0]]);
			return r;
		}
		assert.deepEqual(check([...ranges, ranges[0]]), check(ranges.toReversed()));
	});

	await test("MP-55 confirmed evidence may omit the end or supply a complete forward range", () => {
		const graph = calls();
		const start = { file: "a.ts", line: 2, column: 3 };
		const response = (end: Row) => ({
			...graph, unresolved: [], callImplementations: [],
			edges: [{ from: "a.ts", to: "remote", kind: "CALLS", evidence: [{ ...start, ...end }] }],
		});
		const { r } = evaluate(lab, callRules, { response: response({}), strict: true, code: 1 },
			{ direct: [site("a.ts", 2, 3, "CALLS")], cycles: "satisfied" });
		assert.deepEqual(r.findings[0].evidence, [{ ...start, kind: "CALLS", from: "a.ts", to: "remote" }]);
		for (const end of [{ endLine: 3 }, { endColumn: 4 }, { endLine: 1, endColumn: 5 }, { endLine: 2, endColumn: 3 }]) {
			invalid(response(end));
		}
	});
}

async function candidates(lab: Lab) {
	function check(response: Row, lines: number[]) {
		const decision = lines.length ? "indeterminate" : "satisfied";
		const { r } = evaluate(lab, callRules, { response, strict: true, code: lines.length ? 3 : 0 },
			{ direct: decision, cycles: decision });
		for (const result of r.results) {
			assert.deepEqual(result.unresolved.map((s: Row) => s.line), lines);
			for (const record of result.unresolved) {
				const group = response.callImplementations.find((g: Row) => g.line === record.line);
				assert.equal(record.implementation.exhaustive, group.exhaustive);
				assert.equal(record.implementation.resolution, group.resolution);
				assert.deepEqual(record.implementation.candidates, group.candidates.toSorted((a: Row, b: Row) =>
					a.file.localeCompare(b.file) || a.line - b.line));
			}
		}
		assert.deepEqual(r.diagnostics.map((d: Row) => d.origin), calls().diagnostics);
		return r;
	}
	await test("MP-90 only exhaustive local candidates exclude a return path", () => {
		const graph = calls();
		check(graph, [2]);
		const [first, second] = graph.callImplementations;
		first.candidates = second.candidates;
		check(graph, []);
		Object.assign(second, { resolution: "partial", exhaustive: false, limitations: ["unknown-caller"] });
		check(graph, [3]);
	});

	for (const field of ["nodes", "unresolved", "callImplementations", "candidates", "diagnostics"]) {
		await test("MP-55/90 independent permutation of " + field, () => {
			const graph: Row = calls();
			const reference = check(graph, [2]);
			if (field === "candidates") graph.callImplementations[0].candidates.reverse();
			else graph[field].reverse();
			assert.deepEqual(check(graph, [2]), reference);
		});
	}

	await test("MP-55/90 signature candidate order cannot change call evidence", () => {
		const signatures = [
			{ origin: "project-local", file: "a.ts", line: 6, column: 1, kind: "ArrowFunction" },
			{ origin: "project-local", file: "b.ts", line: 6, column: 1, kind: "ArrowFunction" },
		];
		function withSignatures(signatureCandidates: Row[]) {
			const graph = calls();
			Object.assign(graph.unresolved[0], { evidence: { basis: "ambiguous-binding", signatureCandidates } });
			const r = check(graph, [2]);
			for (const result of r.results) {
				const retained = result.unresolved[0].evidence.signatureCandidates;
				assert.equal(retained.length, 2);
				assert.deepEqual(new Set(retained), new Set(signatures));
			}
			return r;
		}
		assert.deepEqual(withSignatures(signatures), withSignatures(signatures.toReversed()));
	});

	for (const order of ["complete first", "partial first"]) {
		await test("MP-90 reject duplicate implementation groups, " + order, () => {
			const graph = calls();
			const [complete] = graph.callImplementations;
			const partial = { ...complete, resolution: "partial", exhaustive: false, limitations: ["unknown-caller"] };
			const groups = order === "complete first" ? [complete, partial] : [partial, complete];
			const { r } = report(lab, callRules, {
				response: { ...graph, callImplementations: groups }, code: 4, strict: true,
			});
			issue(r, "INVALID_OUTPUT", "analysis");
		});
	}
}

async function cycles(lab: Lab) {
	const policy = {
		...importPolicy, components: { ...importPolicy.components, c: { include: ["c.ts"] } },
		constraints: [cycle],
	};
	const edges = [forward, reverse, dependency("b.ts", "c.ts"), dependency("c.ts", "a.ts")];
	function check(records: Row[]) {
		const { r } = evaluate(lab, policy, {
			response: { ...inventory([...files, "c.ts"]), edges: records }, strict: true, code: 1,
		}, { cycles: "cycle" });
		const finding = r.findings[0];
		assert.deepEqual(finding.members, ["a", "b", "c"]);
		const pair = (e: Row) => [e.from, e.to];
		assert.deepEqual(finding.edges.map(pair), [["a", "b"], ["b", "a"], ["b", "c"], ["c", "a"]]);
		assert.deepEqual(finding.witness.map(pair), [["a", "b"], ["b", "a"]]);
		assert.deepEqual(finding.witness, finding.edges.slice(0, 2).map((edge: Row) => ({
			...edge, evidence: [edge.evidence[0]],
		})));
		for (const edge of finding.edges) {
			assert.ok(edge.evidence.length);
			for (const item of edge.evidence) {
				assert.deepEqual([item.kind, item.file, item.from, item.to],
					["IMPORTS", edge.from + ".ts", edge.from + ".ts", edge.to + ".ts"]);
			}
		}
		return r;
	}
	await test("MP-92 one SCC retains four pairs and the shortest witness under edge reversal", () => {
		assert.deepEqual(check(edges), check(edges.toReversed()));
	});
	await test("MP-55/92 ordering evidence preserves distinct sites and the witness", () => {
		const more = structuredClone(edges);
		more[0].evidence.push({ ...forward.evidence[0], line: 4 });
		const reference = check(more);
		assert.deepEqual(reference.findings[0].edges[0].evidence.map((s: Row) => s.line), [1, 4]);
		more[0].evidence.reverse();
		assert.deepEqual(check(more), reference);
	});
}

export async function reconciliation(lab: Lab) {
	await duplicates(lab);
	await identities(lab);
	await candidates(lab);
	await cycles(lab);
}
