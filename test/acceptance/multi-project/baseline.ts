import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { instrument, Lab, minimal, prepare, read, type Row } from "../harness.ts";
import { evaluate, gap } from "../conformance.ts";
import { callCoverage } from "./call-coverage.ts";
import { projects } from "./compiler.ts";
import { backend, call, callPolicy, conflicting, cycle, dependency, failure, importPolicy, inventory, unknown, unresolved } from "./fixtures.ts";
import { reconciliation } from "./reconciliation.ts";
import { bindings } from "./bindings.ts";
import { collection } from "./collection.ts";
import { selection } from "./selection.ts";

// Each fixture contains only edges of one known ring. A project can witness
// the ring exactly when it occurs in every edge's support set.
function support(ring: string[], graphs: Record<string, { from: string; to: string }[]>) {
	const sets = ring.map((from, i) => {
		const to = ring[(i + 1) % ring.length];
		return new Set(Object.keys(graphs).filter(project =>
			graphs[project].some(edge => edge.from === from && edge.to === to)));
	});
	const witnesses = Object.keys(graphs).filter(project => sets.every(set => set.has(project)));
	return { sets, witnesses: new Set(witnesses) };
}

export async function baseline(args: string[]) {
	const mode = args[0] ?? "corrected";
	assert.ok(["corrected", "dag-3", "dag-4", "dag-5", "dag-6", "dag-7"].includes(mode) && args.length <= 1);
	using temp = mkdtempDisposableSync(join(tmpdir(), "daggerwing-mp-"));
	const build = prepare(temp.path);
	if (mode === "dag-7" || mode === "corrected") await bindings(build, temp.path);
	if (mode === "dag-7") return;
	const lab = new Lab(temp.path, instrument(temp.path, build));
	if (mode === "dag-6" || mode === "corrected") await collection(lab, build);
	if (mode === "dag-6") return;
	if (mode === "dag-5" || mode === "corrected") await selection(lab, build);
	if (mode === "dag-5") return;
	if (mode !== "dag-3") {
		await backendCoverage(lab, mode);
		await callCoverage(lab);
	}
	if (mode === "dag-4") return;
	await importOrders(lab);
	await reconciliation(lab);
	if (mode === "dag-3") return;

	const contract = readFileSync(join(import.meta.dirname, "contract.md"), "utf8");
	await test("MP-01–94 each have a fixture, assertion level and expectation", () => {
		const rows = contract.split("\n").filter(line => /^\| MP-\d+ \|/.test(line));
		assert.equal(rows.length, 94);
		for (const [i, line] of rows.entries()) {
			const [, id, level, fixture, assertion] = line.split("|").map(cell => cell.trim());
			assert.equal(id, "MP-" + String(i + 1).padStart(2, "0"));
			assert.ok(["Domain", "Integration", "CLI"].includes(level) && fixture && assertion, id);
		}
	});

	await test("MP-10/20/35/36: shared inventory, divergent aliases and split dependencies", () => {
		const { a, b, positive } = projects(join(temp.path, "compiler"));
		const policy = {
			version: 1, scope: { include: ["orders/**", "payments/**"] },
			components: { orders: { include: ["orders/**"] }, payments: { include: ["payments/**"] } },
			constraints: [cycle],
		};
		function pairs(records: typeof a.resolutions) {
			return records.filter(([file]) => file !== "shared.ts")
				.map(([from, , to]) => ({ from: from.split("/")[0], to: to.split("/")[0] }));
		}
		const ring = ["orders", "payments"];
		const split = { A: pairs(a.resolutions), B: pairs(b.resolutions) };
		const observed = support(ring, split);
		assert.deepEqual(observed.sets, [new Set(["A"]), new Set(["B"])]);
		assert.equal(observed.witnesses.size, 0);
		assert.deepEqual(support(ring, { union: [...split.A, ...split.B] }).witnesses, new Set(["union"]));
		assert.deepEqual(support(ring, { ...split, A: pairs(positive.resolutions) }).witnesses, new Set(["A"]));
		for (const [project, response] of [["a/tsconfig.json", a.raw], ["b/tsconfig.json", b.raw]] as const) {
			evaluate(lab, { ...policy, project }, { project, response, strict: true }, { cycles: "satisfied" });
		}
		const project = "a/tsconfig.json";
		const { r } = evaluate(lab, { ...policy, project }, {
			project, response: positive.raw, strict: true, code: 1,
		}, { cycles: "cycle" });
		assert.deepEqual(r.findings[0].witness.map(({ from, to, evidence }: Row) => [from, to, evidence[0].file]),
			[["orders", "payments", "orders/send.ts"], ["payments", "orders", "payments/return.ts"]]);
	});

	await test("MP-37: pairwise overlap cannot establish a common witness", () => {
		const files = ["a.ts", "b.ts", "c.ts"];
		const policy = {
			version: 1, constraints: [cycle],
			components: { a: { include: ["a.ts"] }, b: { include: ["b.ts"] }, c: { include: ["c.ts"] } },
		};
		const ab = dependency("a.ts", "b.ts"), bc = dependency("b.ts", "c.ts"), ca = dependency("c.ts", "a.ts");
		const graphs = { A: [ab, bc], B: [bc, ca], C: [ca, ab] };
		const { sets, witnesses } = support(files, graphs);
		assert.deepEqual(sets, [new Set(["A", "C"]), new Set(["A", "B"]), new Set(["B", "C"])]);
		assert.equal(witnesses.size, 0);
		const union = [...new Set(Object.values(graphs).flat())];
		assert.deepEqual(support(files, { union }).witnesses, new Set(["union"]));
		for (const edges of Object.values(graphs)) {
			assert.equal(edges.length, 2);
			evaluate(lab, policy, { response: { ...inventory(files), edges }, strict: true }, { cycles: "satisfied" });
		}
		const { r } = evaluate(lab, policy, {
			response: { ...inventory(files), edges: union }, strict: true, code: 1,
		}, { cycles: "cycle" });
		assert.deepEqual(r.findings[0].members, ["a", "b", "c"]);
		assert.deepEqual(r.findings[0].witness.map(({ from, to }: Row) => [from, to]),
			[["a", "b"], ["b", "c"], ["c", "a"]]);
	});

	await test("MP-47: a missing referenced source leaves a usable partial inventory", () => {
		const file = "src/index.ts";
		const files = { [file]: '/// <reference path="./missing.ts" />\nexport {};' };
		const { r, raw } = lab.run(minimal, { files, args: ["-inspect", "-strict"], code: 3 });
		const data = read(raw);
		assert.deepEqual(data.sourceFiles, [file]);
		const missing = data.diagnostics.find((d: Row) => d.code === "TS6053");
		assert.match(missing.message, /missing\.ts/);
		assert.equal(r.summary.assignedFiles, 1);
		assert.deepEqual(r.diagnostics.find((d: Row) => d.origin?.code === "TS6053").origin, missing);
		assert.ok(r.diagnostics.some((d: Row) => d.coverageGap));
		const { configPath, ...response } = data;
		const ordinary = lab.inspect(minimal, response);
		assert.deepEqual(ordinary.summary, r.summary);
		assert.deepEqual(ordinary.diagnostics, r.diagnostics);

		const repaired = lab.run(minimal, {
			files: { ...files, "src/missing.ts": "export {};" }, args: ["-inspect", "-strict"],
		});
		const complete = read(repaired.raw);
		assert.deepEqual(complete.sourceFiles.toSorted(), [file, "src/missing.ts"]);
		assert.deepEqual(complete.diagnostics ?? [], []);
		assert.equal(repaired.r.summary.assignedFiles, 2);
		assert.deepEqual(repaired.r.diagnostics, []);
	});
}

async function backendCoverage(lab: Lab, mode: string) {
	for (const selection of [{}, { project: "./tsconfig.json" }]) {
		const label = selection.project ? "singular" : "default";
		for (const state of ["missing", "empty", "callable"] as const) {
			await test("MP-63/84/94 " + mode + " " + label + " Backend " + state, () => {
				const response = backend(state);
				const policy = { ...callPolicy, ...selection };
				const inspection = lab.inspect(policy, response, 0, true);
				assert.equal(inspection.summary.assignedFiles, 2);
				assert.deepEqual(inspection.files[0].ownership, { state: "assigned", candidates: ["backend"] });
				assert.deepEqual(inspection.selections, [
					{ constraint: "calls", side: "from", matches: 1, uncertain: 0 },
					{ constraint: "calls", side: "to", matches: Number(state === "callable"), uncertain: 0 },
				]);
				const status = state === "empty" ? "satisfied" : "indeterminate";
				const { r } = evaluate(lab, policy, { response, strict: true, code: status === "satisfied" ? 0 : 3 }, { calls: status });
				checkEnvelope(r);
				for (const output of [inspection, r]) {
					assert.deepEqual(output.diagnostics.flatMap((d: Row) => d.origin ? [d.origin] : []),
						state === "missing" ? [failure] : []);
					assert.equal(output.diagnostics.some((d: Row) => d.code === "EMPTY_SELECTION"), status === "satisfied");
				}
				if (status === "indeterminate") gap(r, "calls", call);
			});
		}
	}
}

async function importOrders(lab: Lab) {
	for (const selection of [{}, { project: "./tsconfig.json" }]) {
		const label = selection.project ? "singular" : "default";
		for (const [order, records, status] of [
			["package first", [unknown, unresolved], "indeterminate"],
			["module first", [unresolved, unknown], "indeterminate"],
			["package only", [unknown], "satisfied"],
		] as const) {
			await test("MP-88/94 " + label + " " + order, () => {
				const { r } = evaluate(lab, { ...importPolicy, ...selection }, {
					response: conflicting([...records]), strict: true, code: status === "satisfied" ? 0 : 3,
				}, { direct: status, cycles: status });
				checkEnvelope(r);
				if (status === "indeterminate") {
					for (const result of r.results) assert.deepEqual(result.unresolved, [unresolved]);
				}
			});
		}

		// Both alternatives can hide a forbidden package. Only unresolved-module
		// can hide the local dependency tested above.
		await test("MP-88/55 " + label + " package evidence", () => {
			const policy = {
				...importPolicy, ...selection,
				constraints: [{
					id: "external", type: "forbid", scope: "external", relationships: ["IMPORTS"],
					from: { component: "a" }, to: { package: "forbidden" },
				}],
			};
			function check(records: typeof unknown[]) {
				const { r } = evaluate(lab, policy, {
					response: conflicting(records), strict: true, code: 3,
				}, { external: "indeterminate" });
				checkEnvelope(r);
				return r;
			}
			const packageFirst = check([unknown, unresolved]);
			const moduleFirst = check([unresolved, unknown]);
			assert.deepEqual(packageFirst, moduleFirst);
			const sites = packageFirst.results[0].unresolved;
			assert.equal(sites.length, 2);
			assert.deepEqual(sites.find((site: Row) => site.reason === "unknown-package"), unknown);
			assert.deepEqual(sites.find((site: Row) => site.reason === "unresolved-module"), unresolved);
		});
	}
}

function checkEnvelope(report: Row) {
	assert.deepEqual(Object.keys(report).sort(),
		["command", "diagnostics", "findings", "project", "reportVersion", "results", "specification", "status"]);
}
