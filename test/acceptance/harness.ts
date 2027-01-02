import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";

// Reports are untrusted JSON. Assertions below check them without importing product types.
export type Row = Record<string, any>;

export const fixture = join(import.meta.dirname, "commerce");
export const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
export const commerce = read(join(fixture, "daggerwing.json"));
export const minimal = { version: 1, components: { app: { include: ["src/**"] } }, constraints: [] };
export const config = read(join(fixture, "tsconfig.json"));
export function put(path: string, value: unknown) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value));
}
export function prepare(base: string) {
	const app = join(base, "app");
	const modules = join(app, "node_modules");
	mkdirSync(app);
	for (const item of ["src", "package.json", "tsconfig.json", "scripts"]) {
		if (existsSync(item)) cpSync(item, join(app, item), { recursive: true });
	}
	// Build from source in a fresh directory, never consume an old dist/.
	symlinkSync(resolve("node_modules"), modules);
	execFileSync("npm", ["run", "build"], { cwd: app, stdio: "inherit" });
	return app;
}
export function instrument(base: string, build: string) {
	const app = join(base, "runtime");
	cpSync(join(build, "package.json"), join(app, "package.json"));
	if (existsSync(join(build, "dist"))) cpSync(join(build, "dist"), join(app, "dist"), { recursive: true });
	const modules = join(app, "node_modules");
	mkdirSync(join(modules, ".bin"), { recursive: true });
	for (const name of Object.keys(read("package.json").dependencies)) {
		if (name !== "metalmark") symlinkSync(resolve("node_modules", name), join(modules, name));
	}
	const pkg = "node_modules/metalmark/package.json";
	const bin = read(pkg).bin.metalmark;
	const executable = join(modules, "metalmark", bin);
	put(join(modules, "metalmark/package.json"), read(pkg));
	symlinkSync(executable, join(modules, ".bin/metalmark"));
	// Only the disposable install is instrumented. Real runs forward to the installed binary.
	put(
		executable,
		`#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const args = process.argv.slice(2);
const log = process.env.AUDIT_LOG;
appendFileSync(log + "/calls", JSON.stringify({args,cwd:process.cwd()})+"\\n");
const mode = process.env.AUDIT_MODE;
if (mode === "projects") {
	const project = resolve(args[args.indexOf("-project") + 1]);
	const response = JSON.parse(readFileSync(log + "/responses", "utf8"))[project];
	console.error(response.stderr);
	process.stdout.write(response.stdout);
	process.exitCode = response.exit;
	process.on("exit", () => appendFileSync(log + "/calls", JSON.stringify({finished:project})+"\\n"));
} else if (mode === "real") {
	const child = spawnSync(${JSON.stringify(resolve(dirname(pkg), bin))},args,{maxBuffer:64*1024*1024});
	if (child.error) throw child.error;
	writeFileSync(log+"/raw",child.stdout);
	process.stdout.write(child.stdout);
	process.stderr.write(child.stderr);
	process.exitCode = child.status ?? 1;
} else {
	console.error("child stderr sentinel");
	process.stdout.write(readFileSync(log+"/response"));
	process.exitCode = mode === "fail" ? 9 : 0;
}
`,
	);
	chmodSync(executable, 0o755);
	return join(app, "dist/cli.js");
}

function snapshot(dir: string): unknown {
	return readdirSync(dir)
		.sort()
		.map((name) => {
			const path = join(dir, name);
			const stat = statSync(path);
			return [name, stat.mtimeMs, stat.isDirectory() ? snapshot(path) : readFileSync(path)];
		});
}
const statuses = ["success", "failed", "invalid-specification", "indeterminate", "operational-error"];
const stages = ["invocation", "parse", "structure", "semantics", "analysis", "binding"];
export function verify(output: Buffer, code: number, command: string | null, completed: boolean) {
	const r = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(output));
	const fields = ["command", "reportVersion", "status", "specification", "diagnostics"];
	if (completed)
		fields.push("project", "summary", "files", "components", "classifications", "interfaces", "selections");
	assert.deepEqual(Object.keys(r).sort(), fields.sort());
	assert.equal(r.command, command);
	assert.equal(r.reportVersion, 1);
	assert.equal(r.status, statuses[code]);
	assert.equal(r.specification.path, "daggerwing.json");
	assert.ok(r.specification.version === 1 || (!completed && code >= 2 && r.specification.version === null));
	assert.ok(Array.isArray(r.diagnostics));
	if (code) assert.ok(r.diagnostics.length);
	const order = (value: string) => Array.from(value, (c) => c.codePointAt(0)!.toString(16).padStart(6, "0")).join("");
	function sorted(records: Row[], keys: string[]) {
		for (let i = 1; i < records.length; i++) {
			for (const key of keys) {
				const a = records[i - 1][key],
					b = records[i][key];
				if (a === b) continue;
				if (a === undefined) break;
				assert.ok(
					b !== undefined && (typeof a === "number" ? a < b : order(a) < order(b)),
					"out of order: " + key + " " + a + " before " + b,
				);
				break;
			}
		}
	}
	for (const stage of stages)
		sorted(
			r.diagnostics.filter((d: Row) => d.stage === stage),
			["code", "path", "file", "line", "column"],
		);
	let previous = -1;
	for (const d of r.diagnostics) {
		assert.match(d.code, /^[A-Z][A-Z0-9_]*$/);
		assert.match(d.message, /\S/);
		assert.ok(["info", "warning", "error"].includes(d.severity));
		const index = stages.indexOf(d.stage);
		assert.ok(index >= 0 && index >= previous);
		previous = index;
		for (const key of ["line", "column"]) if (key in d) assert.ok(Number.isInteger(d[key]) && d[key] > 0);
	}
	if (completed) {
		sorted(r.files, ["file", "sourceId"]);
		for (const list of [r.components, r.classifications, r.interfaces]) sorted(list, ["id"]);
		sorted(r.selections, ["constraint", "side"]);
		for (const f of r.files) {
			assert.ok(Array.isArray(f.declarations));
			if (f.scope !== "governed") {
				assert.equal(f.ownership, null);
				assert.deepEqual(f.classifications, {});
			} else {
				assert.deepEqual(
					Object.keys(f.classifications).sort(),
					r.classifications.map((c: Row) => c.id),
				);
			}
		}
		const s = r.summary;
		assert.equal(r.files.length, s.sourceFiles);
		assert.equal(r.files.filter((f: Row) => f.scope === "governed").length, s.governedFiles);
		for (const state of ["assigned", "unassigned", "ambiguous", "collision"]) {
			assert.equal(s[state + "Files"], r.files.filter((f: Row) => f.ownership?.state === state).length);
		}
		assert.equal(s.assignedFiles + s.unassignedFiles + s.ambiguousFiles + s.collisionFiles, s.governedFiles);
		for (const list of [r.components, r.classifications, r.interfaces, r.selections]) assert.ok(Array.isArray(list));
		for (const c of r.classifications)
			assert.equal(c.assigned + c.absent + c.missing + c.ambiguous + c.undetermined, s.governedFiles);
	}
	return r;
}
export function issue(r: Row, code: string, stage: string, severity = "error", context: Row = {}) {
	const d = r.diagnostics.find(
		(d: Row) =>
			d.code === code && Object.entries(context).every(([k, v]) => JSON.stringify(d[k]) === JSON.stringify(v)),
	);
	assert.ok(d, JSON.stringify({ code, context, actual: r.diagnostics }));
	assert.equal(d.stage, stage);
	assert.equal(d.severity, severity);
	return d;
}
export function graph(sourceFiles: string[], extra: Row = {}) {
	return { sourceFiles, nodes: [], edges: [], unresolved: [], parameterSignatures: [], ...extra };
}
export type Options = {
	args?: string[];
	code?: number;
	files?: Record<string, unknown>;
	project?: string;
	response?: Row | string;
	fail?: boolean;
	again?: boolean;
	ancestor?: boolean;
	command?: string | null;
	commerce?: boolean;
};
export class Lab {
	base: string;
	cli: string;
	count = 0;
	verified = 0;
	constructor(base: string, cli: string) {
		this.base = base;
		this.cli = cli;
	}
	invoke(policy: unknown, opts: Options) {
		const dir = join(this.base, String(opts.again ? this.count : ++this.count));
		const cwd = join(dir, "project");
		const log = join(dir, opts.again ? "repeat" : "log");
		mkdirSync(cwd, { recursive: true });
		mkdirSync(log);
		if (opts.commerce && !opts.again) cpSync(fixture, cwd, { recursive: true });
		if (opts.ancestor) put(join(dir, "daggerwing.json"), minimal);
		if (!opts.again && policy !== undefined) put(join(cwd, "daggerwing.json"), policy);
		for (const [file, data] of Object.entries(opts.files ?? {})) put(join(cwd, file), data);
		const args = opts.args ?? ["-validate"];
		const command = opts.command === undefined ? (args[0]?.slice(1) ?? null) : opts.command;
		const code = opts.code ?? 0;
		const analyse =
			(command === "inspect" || command === "check") &&
			((code !== 2 && code !== 4) || opts.response !== undefined);
		const project = opts.project ?? "tsconfig.json";
		if (opts.response !== undefined) {
			put(
				join(log, "response"),
				typeof opts.response === "string" ? opts.response : { configPath: join(cwd, project), ...opts.response },
			);
		}
		if (analyse && !existsSync(join(cwd, project))) put(join(cwd, project), config);
		const before = snapshot(cwd);
		const child = spawnSync(process.execPath, [this.cli, ...args], {
			cwd,
			timeout: 60000,
			maxBuffer: 64 * 1024 * 1024,
			env: {
				...process.env,
				AUDIT_LOG: log,
				AUDIT_MODE: opts.fail ? "fail" : opts.response === undefined ? "real" : "mock",
				NODE_OPTIONS:
					"--permission --allow-fs-read=* --allow-fs-write=" +
					log +
					" --allow-child-process --allow-worker --no-warnings",
			},
		});
		if (child.error) throw child.error;
		assert.ok(!child.stdout.includes("child stderr sentinel"), "child stderr leaked to stdout");
		assert.deepEqual(snapshot(cwd), before, "project changed");
		assert.equal(child.status, code, child.stderr.toString().slice(-800) + " " + child.stdout.toString().slice(0, 600));
		const calls = join(log, "calls");
		if (!analyse) assert.ok(!existsSync(calls), "unexpected Metalmark invocation");
		else {
			assert.ok(existsSync(calls), "expected Metalmark invocation, received " + child.stdout.toString().slice(0, 600));
			const call = read(calls); // Multiple invocations are not one JSON object.
			const args = call.args;
			const i = args.indexOf("-project");
			assert.ok(i >= 0);
			assert.equal(resolve(call.cwd, args[i + 1]), join(cwd, project));
			args.splice(i, 2);
			assert.deepEqual(args.sort(), ["-graph", "-include-unresolved"]);
		}
		return { stdout: child.stdout, raw: join(log, "raw"), cwd, code, command, project, completed: analyse && code !== 4 };
	}
	run(policy: unknown, opts: Options = {}) {
		const { stdout, raw, cwd, code, command, project, completed } = this.invoke(policy, opts);
		const r = verify(stdout, code, command, completed);
		if (completed) assert.equal(r.project, project);
		this.verified++;
		return { r, stdout, raw, cwd };
	}
	inspect(policy: unknown, response: Row | undefined, code = 0, strict = false, options: Options = {}) {
		return this.run(policy, { args: strict ? ["-inspect", "-strict"] : ["-inspect"], response, code, ...options }).r;
	}
}
