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
	await candidates(lab);
	await cycles(lab);
}
