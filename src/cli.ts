#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseDocument, structure } from "./document.ts";
import { semantics } from "./semantics.ts";
import { normal } from "./paths.ts";
import { diagnosticOrder, type Diagnostic } from "./report.ts";
import { analyse } from "./analysis.ts";
import { inspect } from "./binding.ts";

const args = process.argv.slice(2);
const commands = args.filter((a) => a === "-inspect" || a === "-validate");
const command = commands.length === 1 ? commands[0].slice(1) : null;
const strict = args.includes("-strict");
const diagnostics: Diagnostic[] = [];
const specification = { path: "daggerwing.json", version: null as number | null };
const statuses = ["success", "failed", "invalid-specification", "indeterminate", "operational-error"];
function finish(code: number, result?: ReturnType<typeof inspect>) {
	process.exitCode = code;
	console.log(
		JSON.stringify({
			command,
			reportVersion: 1,
			status: statuses[code],
			specification,
			...result,
			diagnostics: diagnostics.sort(diagnosticOrder),
		}),
	);
}
function main() {
	if (args.length === 1 && args[0] === "-help") {
		console.log(`Daggerwing checks the architectural mapping of a TypeScript project.

Usage:
  daggerwing -help               Show this help from any directory.
  daggerwing -validate           Check the policy without analysing source files.
  daggerwing -inspect            Validate the policy and report ownership, classifications,
                                 entry points and selector matches.
  daggerwing -inspect -strict    Also fail when mapping coverage is incomplete.

Run -validate and -inspect from the directory containing daggerwing.json.
Both write a JSON report to stdout. The default project is ./tsconfig.json.

Exit codes:
  0  Success
  1  Mapping error
  2  Missing or invalid policy
  3  Incomplete mapping coverage in strict mode
  4  Invalid arguments or operational failure`);
		return;
	}
	if (!command || (args.length !== 1 && !(command === "inspect" && args.length === 2 && args[1] === "-strict"))) {
		diagnostics.push({
			stage: "invocation",
			code: "INVALID_ARGUMENTS",
			severity: "error",
			message: "Run daggerwing -help for usage.",
		});
		return finish(4);
	}
	let bytes;
	try {
		bytes = readFileSync(specification.path);
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		diagnostics.push({
			stage: "invocation",
			code: missing ? "POLICY_NOT_FOUND" : "POLICY_READ_FAILED",
			severity: "error",
			message: "Cannot read daggerwing.json.",
		});
		return finish(missing ? 2 : 4);
	}
	const raw = parseDocument(bytes, diagnostics);
	if (raw === undefined) return finish(2);
	if (typeof raw === "object" && raw && "version" in raw && raw.version === 1) specification.version = 1;
	const policy = structure(raw, diagnostics);
	if (!policy) return finish(2);
	semantics(policy, diagnostics);
	if (diagnostics.some((d) => d.severity === "error")) return finish(2);
	if (command === "validate") return finish(0);
	const project = normal(policy.project ?? "tsconfig.json");
	const graph = analyse(project, diagnostics);
	if (!graph) return finish(4);
	const result = inspect(policy, project, graph, diagnostics);
	const failed = diagnostics.some((d) => d.stage === "binding" && d.severity === "error");
	const blocked = strict && diagnostics.some((d) => d.coverageGap);
	finish(failed ? 1 : blocked ? 3 : 0, result);
}
try {
	main();
} catch (error) {
	diagnostics.push({
		stage: "analysis",
		code: "ANALYSIS_FAILED",
		severity: "error",
		message: (error as Error).message,
	});
	finish(4);
}
