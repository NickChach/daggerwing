import { expect, test } from "vitest";
import type { Diagnostic, MappingResult } from "../src/model.ts";
import { formatReport } from "../src/reporting.ts";

test("report v1 selects public diagnostic fields and preserves the entire analyser origin", () => {
	const origin = { code: "TS1000", extra: { trace: "original" } };
	const diagnostic = {
		stage: "analysis",
		code: "ANALYSER_DIAGNOSTIC",
		severity: "warning",
		message: "Example",
		origin,
	} satisfies Diagnostic;
	const internal = { ...diagnostic, trace: "internal" };
	const report = JSON.parse(formatReport("inspect", "success", 1, [internal]));
	expect(report.diagnostics).toEqual([diagnostic]);
});

test("report v1 controls nested fields and ordering without mutating mapping data", () => {
	const extra = { internal: "omit" };
	const paths = ["z.ts", "a.ts"];
	const ids = ["z", "a"];
	const mapping: MappingResult = {
		project: "tsconfig.json",
		summary: {
			sourceFiles: 2, governedFiles: 2, assignedFiles: 0, unassignedFiles: 0,
			ambiguousFiles: 2, collisionFiles: 0, ...extra,
		},
		files: paths.map((file) => ({
			file,
			scope: "governed",
			ownership: { state: "ambiguous", candidates: ids, ...extra },
			classifications: { layer: { state: "ambiguous", candidates: ids, ...extra } },
			declarations: ids,
			...extra,
		})),
		members: new Map([["z", paths], ["a", []]]),
		classifications: ids.map((id) => ({
			id, assigned: 0, absent: 0, missing: 0, ambiguous: 2, undetermined: 0, ...extra,
		})),
		interfaces: ids.map((id) => ({
			id, component: id, entryPoints: paths.map((file) => ({ file, state: "invalid", ...extra })), ...extra,
		})),
		selections: ids.map((constraint) => ({ constraint, side: "from", matches: 0, uncertain: 2, ...extra })),
	};
	const issue: Diagnostic = {
		stage: "binding", code: "AMBIGUOUS_OWNER", severity: "error", message: "Ambiguous", candidates: ids,
	};
	const before = structuredClone(mapping);
	const output = formatReport("inspect", "failed", 1, [issue], mapping);
	expect(output).not.toContain('"internal"');
	const report = JSON.parse(output);
	expect(report.files).toMatchObject([
		{
			file: "a.ts",
			ownership: { candidates: ["a", "z"] },
			classifications: { layer: { candidates: ["a", "z"] } },
			declarations: ["a", "z"],
		},
		{ file: "z.ts" },
	]);
	expect(report.components).toEqual([{ id: "a", files: [] }, { id: "z", files: ["a.ts", "z.ts"] }]);
	expect(report.classifications).toMatchObject([{ id: "a" }, { id: "z" }]);
	expect(report.interfaces).toMatchObject([
		{ id: "a", entryPoints: [{ file: "a.ts" }, { file: "z.ts" }] }, { id: "z" },
	]);
	expect(report.selections).toMatchObject([{ constraint: "a" }, { constraint: "z" }]);
	expect(report.diagnostics[0].candidates).toEqual(["a", "z"]);
	expect(mapping).toEqual(before);
	expect(ids).toEqual(["z", "a"]);
});
