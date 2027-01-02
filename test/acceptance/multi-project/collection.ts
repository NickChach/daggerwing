import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { config, minimal, put, type Lab, type Row } from "../harness.ts";
import { dependency, inventory } from "./fixtures.ts";

const a = "a/tsconfig.json", b = "b/tsconfig.json";
const policy = { ...minimal, projects: ["./" + b, a] };
const bytes = Buffer.from(JSON.stringify(policy));
const commands = ["inspect", "check"];
const consistency = { input: "live", commonSnapshot: "unverified" };

function evidence(root: string, project: string) {
	const target = project === a ? "first.ts" : "second.ts";
	return {
		...inventory(["../shared.ts", target]), configPath: join(root, project),
		edges: [dependency("../shared.ts", target)],
	};
}

type Failure = "exit" | "malformed" | "mismatch" | "reference" | "coordinate" | "reversed"
	| "import-source" | "import-target" | "import-site";

function fixture(lab: Lab, failures: Record<string, Failure> = {}) {
	const root = mkdtempSync(join(lab.base, "collection-"));
	put(join(root, "daggerwing.json"), policy);
	const responses: Row = {};
	for (const project of [a, b]) {
		put(join(root, project), config);
		const graph: Row = evidence(root, project);
		const failure = failures[project];
		if (failure === "mismatch") graph.configPath = join(root, project === a ? b : a);
		if (failure === "reference") graph.edges[0].to = "absent";
		if (failure === "import-source" || failure === "import-target") {
			const edge = graph.edges[0];
			const endpoint = failure === "import-source" ? "from" : "to";
			graph.nodes.push({ id: "load", kind: "function", name: "load", file: edge[endpoint], line: 1, column: 1 });
			edge[endpoint] = "load";
		}
		if (failure === "import-site") {
			// A valid first site must not mask a later site in another inventoried file.
			const edge = graph.edges[0];
			edge.evidence.push({ ...edge.evidence[0], file: edge.to, line: 2 });
		}
		if (failure === "coordinate") graph.edges[0].evidence[0].column = 0;
		if (failure === "reversed") graph.unresolved = [{
			kind: "CALLS", destination: "dynamic", reason: "no-local-target",
			file: "../shared.ts", line: 2, column: 8, endLine: 2, endColumn: 4,
		}];
		responses[join(root, project)] = {
			stdout: failure === "malformed" ? "{broken" : JSON.stringify(graph),
			stderr: project === a ? "first-sentinel" : "second-sentinel",
			exit: failure === "exit" ? 9 : 0,
		};
	}
	put(join(root, "responses"), responses);
	return root;
}

// Only the disposable adapter reads these settings. Restore them before
// running another case, including when a start or assertion fails.
function instrumented<T>(root: string, operation: () => T) {
	const original = process.env;
	try {
		process.env = { ...original, AUDIT_LOG: root, AUDIT_MODE: "projects" };
		return operation();
	} finally {
		process.env = original;
	}
}

function requests(root: string, expected: string[]) {
	const file = join(root, "calls");
	const events: Row[] = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
	assert.equal(events.length, expected.length * 2, "expected one start and finish per project: " + JSON.stringify(events));
	for (const [i, project] of expected.entries()) {
		const { args, cwd } = events[2 * i];
		const index = args.indexOf("-project");
		assert.ok(index >= 0);
		const path = resolve(cwd, args[index + 1]);
		assert.equal(path, join(root, project));
		args.splice(index, 2);
		assert.deepEqual(args.sort(), ["-graph", "-include-unresolved"]);
		assert.deepEqual(events[2 * i + 1], { finished: path });
	}
}

// Adapt only this boundary if the operation model uses different field names.
// No assertion here requires a version 2 report or aggregate rule decisions.
function outcomes(result: Row): Row[] {
	assert.ok(result.analysis, "expected Application to retain project analyses");
	assert.deepEqual(result.analysis.consistency, consistency);
	const projects = result.analysis.projects;
	assert.deepEqual(projects.map((p: Row) => p.project), [a, b]);
	return projects;
}

export async function collection(lab: Lab, build: string) {
	const { run } = await import(pathToFileURL(join(build, "dist/application.js")).href);
	const { analyse } = await import(pathToFileURL(join(dirname(lab.cli), "metalmark.js")).href);
	const real = await import(pathToFileURL(join(build, "dist/metalmark.js")).href);

	await test("adapter control distinguishes usable output from each failed response", () => {
		for (const failure of ["exit", "malformed", "mismatch", "reference", "coordinate", "reversed"] as const) {
			const root = fixture(lab, { [a]: failure });
			const diagnostics: Row[] = [];
			const graph = instrumented(root, () => analyse(join(root, a), diagnostics, () => {}));
			requests(root, [a]);
			assert.equal(graph, undefined, failure);
			assert.deepEqual(diagnostics.map(d => d.code), [failure === "exit" ? "ANALYSIS_FAILED" : "INVALID_OUTPUT"]);
		}
		const root = fixture(lab);
		const diagnostics: Row[] = [];
		const graph = instrumented(root, () => analyse(join(root, b), diagnostics, () => {}));
		requests(root, [b]);
		assert.deepEqual(diagnostics, []);
		assert.deepEqual(graph, evidence(root, b));
	});

	for (const command of commands) {
		for (const projects of [[a, b], [b]]) {
			await test("MP-58 " + command + " sequential CLI requests and attributed stderr " + projects.length, () => {
				// A failed first process must still forward its stderr and allow the next start.
				const root = fixture(lab, command === "check" && projects.length === 2 ? { [a]: "exit" } : {});
				if (projects.length === 1) put(join(root, "daggerwing.json"), { ...minimal, projects: ["./" + b] });
				const child = spawnSync(process.execPath, [lab.cli, "-" + command], {
					cwd: root, encoding: "utf8", timeout: 60000,
					env: { ...process.env, AUDIT_LOG: root, AUDIT_MODE: "projects" },
				});
				if (child.error) throw child.error;
				requests(root, projects);
				assert.equal(child.signal, null);
				assert.doesNotMatch(child.stdout, /sentinel/);
				for (const project of projects) {
					const sentinel = project === a ? "first-sentinel" : "second-sentinel";
					const lines = child.stderr.split("\n").filter(line => line.includes(sentinel));
					assert.equal(lines.length, 1, child.stderr);
					assert.ok(lines[0].includes(project), child.stderr);
				}
			});
		}
		await test("MP-59 " + command + " rejects invalid references before any analysis", () => {
			const invalid = { ...policy, constraints: [{ id: "cycle", type: "acyclic", components: ["unknown"] }] };
			const { r } = lab.run(invalid, { args: ["-" + command], code: 2 });
			assert.ok(r.diagnostics.some((d: Row) => d.code === "UNKNOWN_REFERENCE"));
		});
		await test("MP-43 " + command + " continues after a failed start and retains the second graph", () => {
			const root = fixture(lab);
			const calls: string[] = [];
			const result = run({ command, root, bytes, strict: true, analyse(project: string) {
				calls.push(project);
				if (project === a) throw new Error("failed start sentinel");
				return evidence(root, project);
			} });
			assert.deepEqual(calls, [a, b]);
			const [first, second] = outcomes(result);
			assert.equal(result.status, "operational-error");
			assert.equal(first.graph, undefined);
			assert.ok(first.diagnostics.some((d: Row) => d.severity === "error" && d.message.includes("failed start sentinel")));
			assert.deepEqual(second.graph, evidence(root, b));
			assert.deepEqual(second.diagnostics, []);
		});
	}

	for (const [label, failures] of [
		["MP-43 nonzero exit with plausible stdout", { [a]: "exit" }],
		["MP-44 malformed JSON", { [a]: "malformed" }],
		["MP-45 wrong configuration", { [a]: "mismatch" }],
		["MP-45 dangling edge", { [a]: "reference" }],
		["MP-45 import from a function", { [a]: "import-source" }],
		["MP-45 import targeting a function", { [a]: "import-target" }],
		["MP-45 import evidence from a different inventoried file", { [a]: "import-site" }],
		["MP-45 invalid coordinate", { [a]: "coordinate" }],
		["MP-46 all failed", { [a]: "malformed", [b]: "exit" }],
		["MP-43 later failure", { [b]: "mismatch" }],
	] as const) {
		await test(label + " isolates adapter outcomes", () => {
			const root = fixture(lab, failures);
			const result = instrumented(root, () => run({
				command: "check", root, bytes, strict: false,
				analyse: (project: string, diagnostics: Row[]) => analyse(join(root, project), diagnostics, () => {}),
			}));
			requests(root, [a, b]);
			assert.equal(result.status, "operational-error");
			for (const outcome of outcomes(result)) {
				const failure = (failures as Record<string, Failure>)[outcome.project];
				if (!failure) {
					assert.deepEqual(outcome.graph, evidence(root, outcome.project));
					assert.deepEqual(outcome.diagnostics, []);
					continue;
				}
				assert.equal(outcome.graph, undefined);
				const code = failure === "exit" ? "ANALYSIS_FAILED" : "INVALID_OUTPUT";
				assert.deepEqual(outcome.diagnostics.filter((d: Row) => d.severity === "error").map((d: Row) => d.code), [code]);
			}
		});
	}

	await test("MP-81 unchanged and divergent observations both lack a verified common snapshot", () => {
		const root = fixture(lab);
		for (const same of [true, false]) {
			const graphs = [evidence(root, a), evidence(root, same ? a : b)];
			graphs[1].configPath = join(root, b);
			const expected = structuredClone(graphs);
			const calls: string[] = [];
			const result = run({ command: "inspect", root, bytes, strict: false, analyse(project: string) {
				calls.push(project);
				return graphs[project === a ? 0 : 1];
			} });
			assert.deepEqual(calls, [a, b]);
			assert.deepEqual(outcomes(result).map(p => p.graph), expected);
		}
	});

	for (const solution of [false, true]) {
		await test(solution ? "MP-51 solution config retains its gap without following references" :
			"MP-58 real compiler contexts resolve the same alias independently", () => {
			const root = fixture(lab);
			put(join(root, "shared.ts"), 'import "@storage";');
			for (const name of ["a", "b"]) {
				put(join(root, name, name + ".ts"), "export {};");
				put(join(root, name, "tsconfig.json"), {
					compilerOptions: { ...config.compilerOptions, rootDir: "..", paths: { "@storage": ["./" + name + ".ts"] } },
					files: ["../shared.ts"],
				});
			}
			if (solution) put(join(root, a), { files: [], references: [{ path: "../b" }] });
			const calls: string[] = [];
			const result = run({ command: "inspect", root, bytes, strict: true, analyse(project: string, diagnostics: Row[]) {
				calls.push(project);
				return real.analyse(join(root, project), diagnostics, () => {});
			} });
			assert.deepEqual(calls, [a, b]);
			for (const { project, graph, diagnostics } of outcomes(result)) {
				assert.equal(graph.configPath, join(root, project));
				if (solution && project === a) {
					const gap = diagnostics.find((d: Row) => d.origin?.code === "SOLUTION_CONFIG");
					assert.ok(gap?.coverageGap, JSON.stringify(diagnostics));
					assert.match(gap.message, /select|specify|list/i);
					assert.match(gap.message, /referenced|implementation/i);
				} else {
					const imports = graph.edges.filter((edge: Row) => edge.kind === "IMPORTS");
					assert.equal(imports.length, 1);
					const target = graph.nodes.find((n: Row) => n.id === imports[0].to);
					assert.equal(target.file, project === a ? "a.ts" : "b.ts");
					assert.equal(imports[0].evidence[0].file, "../shared.ts");
					assert.equal(imports[0].evidence[0].import.specifier, "@storage");
				}
			}
		});
	}
}
