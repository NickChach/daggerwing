import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { instrument, Lab, minimal, prepare, read, type Row } from "../harness.ts";
import { evaluate, gap } from "../conformance.ts";
import { projects } from "./compiler.ts";
import { backend, call, callPolicy, conflicting, cycle, dependency, failure, importPolicy, inventory, unknown, unresolved } from "./fixtures.ts";

const historical = { missing: "satisfied", packageFirst: "indeterminate", moduleFirst: "satisfied" } as const;
const corrected = { missing: "indeterminate", packageFirst: "indeterminate", moduleFirst: "indeterminate" } as const;
export async function baseline(args: string[]) {
	const mode = args[0] ?? "historical";
	assert.ok(["historical", "corrected"].includes(mode) && args.length <= 1);
	const expected = mode === "historical" ? historical : corrected;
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

	using temp = mkdtempDisposableSync(join(tmpdir(), "daggerwing-mp-"));
	const lab = new Lab(temp.path, instrument(temp.path, prepare(temp.path)));

	await test("MP-10/20/35/36: shared inventory, divergent aliases and split dependencies", () => {
		const { a, b, positive } = projects(join(temp.path, "compiler"));
		const policy = {
			version: 1, scope: { include: ["orders/**", "payments/**"] },
			components: { orders: { include: ["orders/**"] }, payments: { include: ["payments/**"] } },
			constraints: [cycle],
		};
		function pairs(records: string[][]) {
			return records.filter(([file]) => file !== "shared.ts")
				.map(([from, , to]) => [from.split("/")[0], to.split("/")[0]]).sort();
		}
		const ring = [["orders", "payments"], ["payments", "orders"]];
		assert.deepEqual(pairs(a.resolutions), [ring[0]]);
		assert.deepEqual(pairs(b.resolutions), [ring[1]]);
		assert.deepEqual(pairs([...a.resolutions, ...b.resolutions]), ring);
		assert.deepEqual(pairs(positive.resolutions), ring);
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
		const graphs = [[ab, bc], [bc, ca], [ca, ab]];
		const union = [...new Set(graphs.flat())];
		assert.deepEqual(union.map(e => [e.from, e.to]), [["a.ts", "b.ts"], ["b.ts", "c.ts"], ["c.ts", "a.ts"]]);
		for (const edge of union) assert.equal(graphs.filter(g => g.includes(edge)).length, 2);
		for (const edges of graphs) {
			assert.equal(edges.length, 2);
			evaluate(lab, policy, { response: { ...inventory(files), edges }, strict: true }, { cycles: "satisfied" });
		}
		const { r } = evaluate(lab, policy, {
			response: { ...inventory(files), edges: union }, strict: true, code: 1,
		}, { cycles: "cycle" });
		assert.deepEqual(r.findings[0].members, ["a", "b", "c"]);
	});

	await test("MP-47: a missing referenced source leaves a usable partial inventory", () => {
		const file = "src/index.ts";
		const files = { [file]: '/// <reference path="./missing.d.ts" />\nexport {};' };
		const { r, raw } = lab.run(minimal, { files, args: ["-inspect", "-strict"], code: 3 });
		const data = read(raw);
		assert.deepEqual(data.sourceFiles, [file]);
		const missing = data.diagnostics.find((d: Row) => d.code === "TS6053");
		assert.match(missing.message, /missing\.d\.ts/);
		assert.equal(r.summary.assignedFiles, 1);
		assert.deepEqual(r.diagnostics.find((d: Row) => d.origin?.code === "TS6053").origin, missing);
		assert.ok(r.diagnostics.some((d: Row) => d.coverageGap));
		const { configPath, ...response } = data;
		lab.inspect(minimal, response);
	});

	for (const selection of [{}, { project: "./tsconfig.json" }]) {
		const label = selection.project ? "singular" : "default";
		for (const state of ["missing", "empty", "callable"] as const) {
			await test("MP-63/94 " + mode + " " + label + " Backend " + state, () => {
				const response = backend(state);
				const policy = { ...callPolicy, ...selection };
				const inspection = lab.inspect(policy, response, 0, true);
				assert.equal(inspection.summary.assignedFiles, 2);
				assert.deepEqual(inspection.files[0].ownership, { state: "assigned", candidates: ["backend"] });
				assert.equal(inspection.selections.find((s: Row) => s.side === "to").matches, Number(state === "callable"));
				const status = state === "missing" ? expected.missing : state === "empty" ? "satisfied" : "indeterminate";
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
		for (const [order, records, status] of [
			["package first", [unknown, unresolved], expected.packageFirst],
			["module first", [unresolved, unknown], expected.moduleFirst],
			["package only", [unknown], "satisfied"],
		] as const) {
			await test("MP-88/94 " + mode + " " + label + " " + order, () => {
				const { r } = evaluate(lab, { ...importPolicy, ...selection }, {
					response: conflicting([...records]), strict: true, code: status === "satisfied" ? 0 : 3,
				}, { direct: status, cycles: status });
				checkEnvelope(r);
				if (status === "indeterminate") for (const result of r.results) {
					assert.ok(result.unresolved.some((site: Row) => site.reason === "unresolved-module" &&
						site.file === "a.ts" && site.line === 1 && site.column === 8 && site.specifier === unknown.specifier));
				}
			});
		}
	}
}

function checkEnvelope(report: Row) {
	assert.deepEqual(Object.keys(report).sort(),
		["command", "diagnostics", "findings", "project", "reportVersion", "results", "specification", "status"]);
}
