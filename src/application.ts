import { inspect, normal } from "./mapping.ts";
import type { Command, Diagnostic, Graph, MappingResult, Status } from "./model.ts";
import { validate } from "./policy.ts";
import { formatReport } from "./reporting.ts";

type Invocation =
	| { command: Command | null; error: Diagnostic }
	| { command: "validate"; bytes: Buffer }
	| {
			command: "inspect";
			bytes: Buffer;
			root: string;
			strict: boolean;
			analyse: (project: string, diagnostics: Diagnostic[]) => Graph | undefined;
	  };

export function run(request: Invocation) {
	const diagnostics: Diagnostic[] = [];
	let version: number | null = null;
	function finish(status: Status, result?: MappingResult) {
		return { status, output: formatReport(request.command, status, version, diagnostics, result) };
	}
	if ("error" in request) {
		diagnostics.push(request.error);
		return finish(request.error.code === "POLICY_NOT_FOUND" ? "invalid-specification" : "operational-error");
	}
	try {
		const validated = validate(request.bytes, diagnostics);
		version = validated.version;
		const policy = validated.policy;
		if (!policy) return finish("invalid-specification");
		if (request.command === "validate") return finish("success");

		const project = normal(policy.project ?? "tsconfig.json");
		const graph = request.analyse(project, diagnostics);
		if (!graph) return finish("operational-error");
		const result = inspect(policy, request.root, project, graph, diagnostics);
		const failed = diagnostics.some((d) => d.stage === "binding" && d.severity === "error");
		const blocked = request.strict && diagnostics.some((d) => d.coverageGap);
		return finish(failed ? "failed" : blocked ? "indeterminate" : "success", result);
	} catch (error) {
		diagnostics.push({
			stage: "analysis",
			code: "ANALYSIS_FAILED",
			severity: "error",
			message: (error as Error).message,
		});
		return finish("operational-error");
	}
}
