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

function invoke(args: string[]) {
	const commands = args.filter((a) => a === "-inspect" || a === "-validate");
	const command: Command | null = commands.length !== 1 ? null : commands[0] === "-inspect" ? "inspect" : "validate";
	if (!command || (args.length !== 1 && !(command === "inspect" && args.length === 2 && args[1] === "-strict"))) {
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
	let bytes;
	try {
		bytes = readFileSync("daggerwing.json");
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		return run({
			command,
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
		bytes,
		root: process.cwd(),
		strict: args.includes("-strict"),
		analyse: (project, diagnostics) => analyse(project, diagnostics, (data) => process.stderr.write(data)),
	});
}

const args = process.argv.slice(2);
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
} else {
	const { status, output } = invoke(args);
	process.exitCode = exitCodes[status];
	console.log(output);
}
