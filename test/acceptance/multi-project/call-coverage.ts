import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, gap } from "../conformance.ts";
import type { Lab, Row } from "../harness.ts";
import { backend, call, callPolicy, cycle, dependency, failure, inventory } from "./fixtures.ts";

const [rule] = callPolicy.constraints;
const vendor = "vendor/other.ts";
const local = {
	...call, destination: "project-local",
	evidence: { basis: "unindexed-declaration", declaration: { file: vendor, line: 1, column: 1 } },
};
const components = { ...callPolicy.components, vendor: { include: [vendor] } };
const cycles = { ...cycle, relationships: ["CALLS", "IMPORTS"] };

function emptyPaths(report: Row) {
	return report.diagnostics.filter((d: Row) => d.code === "EMPTY_SELECTION").map((d: Row) => d.path);
}

export async function callCoverage(lab: Lab) {
	for (const missing of [true, false]) {
		await test("MP-63 origin mapping " + (missing ? "missing" : "restored"), () => {
			const policy = { ...callPolicy, constraints: [{ ...rule, from: { component: "frontend", kind: "function" } }] };
			const origin = { ...failure, file: "frontend.ts", message: "Frontend mapping unavailable" };
			const response = { ...backend("callable"), unresolved: [], diagnostics: missing ? [origin] : [] };
			const inspection = lab.inspect(policy, response, 0, true);
			const { r } = evaluate(lab, policy, { response, strict: true, code: missing ? 3 : 0 },
				{ calls: missing ? "indeterminate" : "not-applicable" });
			assert.deepEqual(inspection.selections[0], { constraint: "calls", side: "from", matches: 0, uncertain: 0 });
			assert.deepEqual(r.results[0].unresolved ?? [], []);
			for (const output of [inspection, r]) {
				assert.deepEqual(output.diagnostics.flatMap((d: Row) => d.origin ? [d.origin] : []), missing ? [origin] : []);
				assert.deepEqual(emptyPaths(output), missing ? [] : ["/constraints/0/from"]);
			}
		});
	}

	await test("MP-63 missing destination alone cannot invent a call", () => {
		const response = { ...backend("missing"), unresolved: [] };
		const inspection = lab.inspect(callPolicy, response, 0, true);
		const { r } = evaluate(lab, callPolicy, { response, strict: true }, { calls: "satisfied" });
		for (const output of [inspection, r]) assert.deepEqual(emptyPaths(output), []);
	});

	for (const present of [false, true]) {
		// Keep every node and observation identical. Only inventory membership changes.
		const graph = inventory(["frontend.ts", "backend.ts"]);
		const response = { ...graph, sourceFiles: present ? [...graph.sourceFiles, vendor] : graph.sourceFiles, unresolved: [local] };
		const label = "unindexed declaration " + (present ? "inside" : "outside") + " inventory";
		for (const file of [vendor, "backend.ts"]) {
			await test(label + " against " + file, () => {
				const policy = { version: 1, components, constraints: [{ ...rule, to: { file, kind: "function" } }] };
				const relevant = file === vendor;
				const inspection = lab.inspect(policy, response, 0, true);
				assert.equal(inspection.files.some((f: Row) => f.file === vendor), present);
				const { r } = evaluate(lab, policy, { response, strict: true, code: relevant ? 3 : 0 },
					{ calls: relevant ? "indeterminate" : "satisfied" });
				if (relevant) {
					assert.deepEqual(r.results[0].unresolved, [local]);
					for (const output of [inspection, r]) assert.deepEqual(emptyPaths(output), []);
				}
			});
		}
		await test(label + " cannot close a Backend return path", () => {
			const policy = { version: 1, components, constraints: [cycles] };
			evaluate(lab, policy, {
				response: { ...response, edges: [dependency("backend.ts", "frontend.ts")] }, strict: true,
			}, { cycles: "satisfied" });
		});
	}

	await test("unindexed declaration can close a return path from its known owner", () => {
		const response = {
			...inventory(["frontend.ts", vendor]), unresolved: [local], edges: [dependency(vendor, "frontend.ts")],
		};
		const { r } = evaluate(lab, { version: 1, components, constraints: [cycles] },
			{ response, strict: true, code: 3 }, { cycles: "indeterminate" });
		gap(r, "cycles", local);
	});

	await test("MP-63 hidden callable can close a Backend return path", () => {
		const response = { ...backend("missing"), edges: [dependency("backend.ts", "frontend.ts")] };
		const { r } = evaluate(lab, { ...callPolicy, constraints: [cycles] },
			{ response, strict: true, code: 3 }, { cycles: "indeterminate" });
		gap(r, "cycles", call);
	});

	await test("MP-76 unrelated file and import predicates exclude the Backend gap", () => {
		const policy = { ...callPolicy, constraints: [
			{ ...rule, to: { file: "frontend.ts", kind: "function" } },
			{ ...rule, id: "imports", relationships: ["IMPORTS"], to: { component: "backend" } },
		] };
		evaluate(lab, policy, { response: backend("missing"), strict: true }, { calls: "satisfied", imports: "satisfied" });
	});

	for (const exhaustive of [true, false]) {
		await test("MP-76 local candidates " + (exhaustive ? "exhaustive" : "partial"), () => {
			const graph = backend("missing");
			const candidate = { id: "local", file: call.file, line: 1, column: 1 };
			graph.nodes.push({ ...candidate, kind: "function", name: candidate.id });
			const { file, line, column, endLine, endColumn } = call;
			const group = {
				file, line, column, endLine, endColumn, basis: "conditional", candidates: [candidate], exhaustive,
				...(exhaustive ? { resolution: "resolved" } : { resolution: "partial", limitations: ["unknown-caller"] }),
			};
			const response = { ...graph, callImplementations: [group] };
			const { r } = evaluate(lab, callPolicy, { response, strict: true, code: exhaustive ? 0 : 3 },
				{ calls: exhaustive ? "satisfied" : "indeterminate" });
			if (!exhaustive) gap(r, "calls", { ...call, implementation: { exhaustive, candidates: [candidate] } });
		});
	}

	for (const eligible of [false, true]) {
		await test("MP-91 mixed target counts " + (eligible ? "with open call" : "without source"), () => {
			// A guessed file contributes one uncertain match. The mapper failure
			// may hide a function but cannot add an observed selector match.
			const graph = inventory(eligible ? ["backend.ts", "frontend.ts"] : ["backend.ts"]);
			const guess = dependency("backend.ts", "guess.ts");
			guess.evidence[0].import.resolution = "relative-path";
			graph.nodes.push({ id: "guess.ts", name: "guess.ts", kind: "file", file: "guess.ts" });
			const response = { ...graph, diagnostics: [failure], edges: [guess], unresolved: eligible ? [call] : [] };
			const policy = { ...callPolicy, constraints: [{ ...rule, to: { file: ["backend.ts", "guess.ts"], kind: ["file", "function"] } }] };
			const inspection = lab.inspect(policy, response, 0, true);
			assert.deepEqual(inspection.selections, [
				{ constraint: "calls", side: "from", matches: Number(eligible), uncertain: 0 },
				{ constraint: "calls", side: "to", matches: 1, uncertain: 1 },
			]);
			const { r } = evaluate(lab, policy, { response, strict: true, code: eligible ? 3 : 0 },
				{ calls: eligible ? "indeterminate" : "not-applicable" });
			for (const output of [inspection, r]) assert.deepEqual(emptyPaths(output), eligible ? [] : ["/constraints/0/from"]);
			if (eligible) gap(r, "calls", call);
		});
	}
}
