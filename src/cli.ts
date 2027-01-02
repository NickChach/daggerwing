#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { run } from "./application.ts";
import { analyse } from "./metalmark.ts";
import type { Command, Status } from "./model.ts";

const exitCodes: Record<Status, number> = {
	success: 0,
	failed: 1,
	"invalid-specification": 2,
	indeterminate: 3,
	"operational-error": 4,
};

function forwardError(project: string, data: Uint8Array) {
	const label = JSON.stringify(project);
	const lines = Buffer.from(data).toString("utf8").replace(/\r?\n$/, "").split(/\r?\n/);
	for (const line of lines) process.stderr.write(`[${label}] ${line}\n`);
}

function invoke(args: string[]) {
	const commands = args.filter((a) => a === "-inspect" || a === "-validate" || a === "-check");
	const command = commands.length === 1 ? commands[0].slice(1) as Command : null;
	const flags = args.slice(1);
	const valid = flags.every((flag) =>
		(flag === "-strict" && command !== "validate") || (flag === "-human" && command === "check"),
	);
	if (!command || args[0] !== commands[0] || !valid || new Set(flags).size !== flags.length) {
		return run({
			command,
			error: {
				stage: "invocation",
				code: "INVALID_ARGUMENTS",
				severity: "error",
				message: "Run daggerwing -help for usage.",
			},
		});
	}
	const human = flags.includes("-human");
	let bytes;
	try {
		bytes = readFileSync("daggerwing.json");
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		return run({
			command,
			human,
			error: {
				stage: "invocation",
				code: missing ? "POLICY_NOT_FOUND" : "POLICY_READ_FAILED",
				severity: "error",
				message: "Cannot read daggerwing.json.",
			},
		});
	}
	if (command === "validate") return run({ command, bytes });
	return run({
		command,
		human,
		bytes,
		root: process.cwd(),
		strict: args.includes("-strict"),
		analyse: (project, diagnostics, plural) => analyse(project, diagnostics, (data) => {
			if (plural) forwardError(project, data);
			else process.stderr.write(data);
		}),
	});
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "-help") {
	console.log(`Daggerwing checks a TypeScript project against its architecture policy.

Usage:
  daggerwing -help               Show this help from any directory.
  daggerwing -validate           Check the policy without analysing source files.
  daggerwing -inspect            Validate the policy and report ownership, classifications,
                                 entry points and selector matches.
  daggerwing -inspect -strict    Also fail when mapping coverage is incomplete.
  daggerwing -check              Evaluate constraints and report violations and coverage.
  daggerwing -check -strict      Also fail on incomplete coverage.
  Append -human to either check command for a text report.

Run -validate, -inspect and -check from the directory containing daggerwing.json.
Reports default to JSON on stdout. The default project is ./tsconfig.json.

Exit codes:
  0  Success
  1  Mapping error or error-level violation
  2  Missing or invalid policy
  3  Incomplete coverage in strict mode
  4  Invalid arguments or operational failure`);
} else {
	const { status, output } = invoke(args);
	process.exitCode = exitCodes[status];
	console.log(output);
}
