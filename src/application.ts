import { check } from "./conformance.ts";
import { inspect } from "./mapping.ts";
import type { Command, Diagnostic, Evaluation, Graph, MappingResult, Status } from "./model.ts";
import { validate } from "./policy.ts";
import { formatReport } from "./reporting.ts";

type Invocation = (
	| { command: Command | null; error: Diagnostic }
	| { command: "validate"; bytes: Buffer }
	| {
			command: "inspect" | "check";
			bytes: Buffer;
			root: string;
			strict: boolean;
			analyse: (project: string, diagnostics: Diagnostic[]) => Graph | undefined;
	  }) & { human?: boolean };

export function run(request: Invocation) {
	const diagnostics: Diagnostic[] = [];
	let version: number | null = null;
	function finish(status: Status, result?: MappingResult, evaluations?: Evaluation[]) {
		const output = formatReport(request.command, status, version, diagnostics, result, evaluations, request.human);
		return { status, output };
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

		const { selection } = validated;
		if (selection.reportVersion === 2) {
			diagnostics.push({
				stage: "analysis",
				severity: "error",
				code: "UNSUPPORTED_PROJECT_LIST",
				path: "/projects",
				message: "This build supports project lists for validation only.",
			});
			return finish("operational-error");
		}
		const [{ project }] = selection.projects;
		const graph = request.analyse(project, diagnostics);
		if (!graph) return finish("operational-error");
		const result = inspect(policy, request.root, project, graph, diagnostics);
		const evaluations = request.command === "check" ? check(policy, request.root, graph, result) : undefined;
		const failed = diagnostics.some((d) => d.stage === "binding" && d.severity === "error") ||
			evaluations?.some((e) => e.status === "violated" && e.severity === "error");
		const blocked = request.strict && (diagnostics.some((d) => d.coverageGap) || evaluations?.some((e) => e.partial));
		return finish(failed ? "failed" : blocked ? "indeterminate" : "success", result, evaluations);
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
