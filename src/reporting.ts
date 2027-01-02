import { checkFields, humanReport } from "./reporting/conformance.ts";
import {
	compare,
	ordered,
	stages,
	type Classification,
	type Command,
	type Diagnostic,
	type Evaluation,
	type FileRecord,
	type MappingResult,
	type Ownership,
	type Status,
} from "./model.ts";

function diagnosticOrder(a: Diagnostic, b: Diagnostic) {
	if (a.stage !== b.stage) return stages.indexOf(a.stage) - stages.indexOf(b.stage);
	for (const key of ["code", "path", "file", "line", "column"] as const) {
		const x = a[key],
			y = b[key];
		if (x === y) continue;
		if (x === undefined) return -1;
		if (y === undefined) return 1;
		return typeof x === "number" ? x - Number(y) : compare(x, String(y));
	}
	return compare(JSON.stringify(a), JSON.stringify(b));
}

const diagnosticFields = new Set<string>([
	"stage", "code", "severity", "message", "project", "path", "file", "line", "column", "constraint",
	"dimension", "interface", "candidates", "coverageGap", "origin",
] satisfies (keyof Diagnostic)[]);

function diagnosticRecord(diagnostic: Diagnostic): Diagnostic {
	// Preserve the original analyser record in origin and the existing diagnostic key order.
	const record = Object.fromEntries(Object.entries(diagnostic).filter(([key]) => diagnosticFields.has(key)));
	if (diagnostic.candidates) record.candidates = diagnostic.candidates.toSorted(compare);
	return record as Diagnostic;
}

function bindingRecord({ state, candidates }: Ownership | Classification) {
	return { state, candidates: candidates.toSorted(compare) };
}

function fileRecord(record: FileRecord) {
	return {
		file: record.file,
		scope: record.scope,
		ownership: record.ownership && bindingRecord(record.ownership),
		classifications: Object.fromEntries(ordered(record.classifications).map(([id, value]) => [id, bindingRecord(value)])),
		declarations: record.declarations.toSorted(compare),
		sourceId: record.sourceId,
	};
}

function byId(a: { id: string }, b: { id: string }) {
	return compare(a.id, b.id);
}

function inspectionFields(result: MappingResult) {
	const { sourceFiles, governedFiles, assignedFiles, unassignedFiles, ambiguousFiles, collisionFiles } = result.summary;
	return {
		project: result.project,
		summary: { sourceFiles, governedFiles, assignedFiles, unassignedFiles, ambiguousFiles, collisionFiles },
		files: result.files
			.toSorted((a, b) => compare(a.file, b.file) || compare(a.sourceId ?? "", b.sourceId ?? ""))
			.map(fileRecord),
		components: Array.from(result.members, ([id, files]) => ({ id, files: files.toSorted(compare) })).sort(byId),
		classifications: result.classifications.toSorted(byId).map(
			({ id, assigned, absent, missing, ambiguous, undetermined }) =>
				({ id, assigned, absent, missing, ambiguous, undetermined }),
		),
		interfaces: result.interfaces.toSorted(byId).map(({ id, component, entryPoints }) => ({
			id,
			component,
			entryPoints: entryPoints
				.toSorted((a, b) => compare(a.file, b.file))
				.map(({ file, state }) => ({ file, state })),
		})),
		selections: result.selections
			.toSorted((a, b) => compare(a.constraint, b.constraint) || compare(a.side, b.side))
			.map(({ constraint, side, matches, uncertain }) => ({ constraint, side, matches, uncertain })),
	};
}

export function formatReport(
	command: Command | null,
	status: Status,
	version: number | null,
	diagnostics: Diagnostic[],
	result?: MappingResult,
	evaluations?: Evaluation[],
	human = false,
) {
	const issues = diagnostics.map(diagnosticRecord).sort(diagnosticOrder);
	const report = result && evaluations ? checkFields(result.project, evaluations) : undefined;
	if (human) return humanReport(status, issues, report);
	return JSON.stringify({
		command,
		reportVersion: 1,
		status,
		specification: { path: "daggerwing.json", version },
		...(report ?? (result && inspectionFields(result))),
		diagnostics: issues,
	});
}
