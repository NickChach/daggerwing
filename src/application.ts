import { check } from "./conformance.ts";
import { analysisDiagnostics, inspect, mapProjects } from "./mapping.ts";
import type { Analysis, ProjectAnalysis, SharedMapping, Command, Diagnostic, Evaluation, Graph, MappingResult, Status } from "./model.ts";
import { validate, type Policy } from "./policy.ts";
import { formatReport } from "./reporting.ts";

type Analyser = (project: string, diagnostics: Diagnostic[], plural?: boolean) => Graph | undefined;

function collect(
	projects: readonly { project: string; pointer: string }[],
	policy: Policy,
	root: string,
	analyse: Analyser,
): Analysis {
	const outcomes: ProjectAnalysis[] = [];
	for (const { project, pointer } of projects) {
		const diagnostics: Diagnostic[] = [];
		try {
			const graph = analyse(project, diagnostics, true);
			if (graph) {
				const gaps = analysisDiagnostics(policy, root, graph, diagnostics);
				outcomes.push({ project, pointer, diagnostics, status: "success", graph, gaps });
				continue;
			}
			if (!diagnostics.some(d => d.severity === "error"))
				diagnostics.push({ stage: "analysis", severity: "error", code: "ANALYSIS_FAILED", message: "No graph returned." });
		} catch (error) {
			diagnostics.push({
				stage: "analysis", severity: "error", code: "ANALYSIS_FAILED",
				message: error instanceof Error ? error.message : String(error),
			});
		}
		outcomes.push({ project, pointer, diagnostics, status: "operational-error" });
	}
	return { consistency: { input: "live", commonSnapshot: "unverified" }, projects: outcomes };
}

type Invocation = (
	| { command: Command | null; error: Diagnostic }
	| { command: "validate"; bytes: Buffer }
	| {
			command: "inspect" | "check";
			bytes: Buffer;
			root: string;
			strict: boolean;
			analyse: Analyser;
	  }) & { human?: boolean };

export function run(request: Invocation) {
	const diagnostics: Diagnostic[] = [];
	let version: number | null = null;
	let analysis: Analysis | undefined;
	let mapping: SharedMapping | undefined;
	function finish(status: Status, result?: MappingResult, evaluations?: Evaluation[]) {
		const output = formatReport(request.command, status, version, diagnostics, result, evaluations, request.human);
		return { status, output, analysis, mapping };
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
			analysis = collect(selection.projects, policy, request.root, request.analyse);
			for (const outcome of analysis.projects) {
				for (const issue of outcome.diagnostics)
					diagnostics.push({ ...issue, project: outcome.project, path: issue.path ?? outcome.pointer });
			}
			mapping = mapProjects(policy, request.root, analysis);
			if (mapping) diagnostics.push(...mapping.diagnostics);
			// Inventory binding alone cannot establish a successful inspection or check.
			if (analysis.projects.every(p => p.status === "success")) {
				diagnostics.push({
					stage: "analysis", severity: "error", code: "AGGREGATE_REPORT_UNAVAILABLE", path: "/projects",
					message: "Project analysis completed. Aggregate inspection and checking are not yet available.",
				});
			}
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
