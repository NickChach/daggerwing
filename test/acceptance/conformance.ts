import assert from "node:assert/strict";
import { type Lab, type Options, type Row } from "./harness.ts";

type Site = [file: string, line: number, column: number, relationship: string];
type Expected = Record<string, "satisfied" | "not-applicable" | "indeterminate" | "cycle" | Site[]>;
type CheckOptions = Pick<Options, "commerce" | "files" | "response" | "project" | "fail" | "code"> & {
	strict?: boolean;
	partial?: string[];
};

export const site = (file: string, line: number, column: number, kind = "IMPORTS"): Site => [file, line, column, kind];

function args(strict?: boolean) {
	return strict ? ["-check", "-strict"] : ["-check"];
}

export function report(lab: Lab, policy: unknown, options: CheckOptions) {
	const { stdout, code, raw, completed, project } = lab.invoke(policy, { ...options, args: args(options.strict) });
	const r = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(stdout));
	assert.equal(r.command, "check");
	assert.equal(r.reportVersion, 1);
	assert.equal(r.status, ["success", "failed", "invalid-specification", "indeterminate", "operational-error"][code]);
	assert.equal(r.specification.path, "daggerwing.json");
	assert.ok(Array.isArray(r.diagnostics));
	if (completed) {
		assert.equal(r.specification.version, 1);
		assert.equal(r.project, project);
		assert.ok(Array.isArray(r.results));
		assert.ok(Array.isArray(r.findings));
	} else {
		assert.ok(!("results" in r) && !("findings" in r), "stopped before evaluation");
	}
	lab.verified++;
	return { r, raw };
}

// Check the complete set of decisions and source occurrences, independent of edge grouping.
export function evaluate(lab: Lab, policy: Row, options: CheckOptions, expected: Expected) {
	const { r, raw } = report(lab, policy, options);
	const ids = Object.keys(expected).sort();
	assert.deepEqual(policy.constraints.map((c: Row) => c.id).sort(), ids, "missing test expectation");
	assert.deepEqual(r.results.map((result: Row) => result.constraint), ids);
	const findings: Row[] = r.findings;
	const found = findings.map((f) => f.constraint);
	assert.deepEqual(found, found.toSorted());
	assert.deepEqual([...new Set(found)], ids.filter((id) => Array.isArray(expected[id]) || expected[id] === "cycle"));
	for (const result of r.results) {
		const id = result.constraint;
		const decision = expected[id];
		const violations = findings.filter((f) => f.constraint === id);
		const partial = decision === "indeterminate" || options.partial?.includes(id);
		assert.equal(result.status, Array.isArray(decision) || decision === "cycle" ? "violated" : decision, id);
		assert.equal(result.severity, policy.constraints.find((c: Row) => c.id === id).severity ?? "error", id);
		assert.equal(result.coverage, partial ? "partial" : "complete", id);
		if (!partial) assert.deepEqual(result.unresolved ?? [], [], id);
		for (const finding of violations) assert.equal(finding.status, "violated", id);
		if (decision === "cycle") assert.equal(violations.length, 1, id);
		if (!Array.isArray(decision)) continue;
		const actual = violations.flatMap((f) => {
			assert.ok(f.evidence.length > 0, id);
			return f.evidence.map((e: Row) => {
				assert.equal(f.source.file, e.file, id);
				return [e.file, e.line, e.column, f.relationship];
			});
		});
		assert.deepEqual(actual.sort(), decision.toSorted(), id);
	}
	return { r, raw };
}

export function gap(r: Row, id: string, expected: Row) {
	const sites = r.results.find((result: Row) => result.constraint === id).unresolved;
	assert.equal(sites.length, 1, id);
	assert.partialDeepStrictEqual(sites[0], expected, id);
}

export function human(lab: Lab, policy: Row, options: CheckOptions, r: Row) {
	const { stdout } = lab.invoke(policy, { ...options, args: [...args(options.strict), "-human"], again: true });
	const text = new TextDecoder("utf8", { fatal: true }).decode(stdout);
	assert.doesNotMatch(text, /^\s*[{\[]/);
	const lines = text.split("\n");
	for (const result of r.results) {
		const summaries = lines.filter((line) => {
			const words = line.toLowerCase().split(/[^a-z0-9-]+/);
			return words.includes(result.constraint) && words.includes(result.status) && words.includes(result.severity);
		});
		assert.equal(summaries.length, 1, result.constraint + " in " + text);
		const findings = r.findings.filter((f: Row) => f.constraint === result.constraint);
		const sites = [...findings.flatMap((f: Row) => f.evidence), ...(result.unresolved ?? [])];
		for (const e of sites) {
			const location = [e.file, e.line, e.column].join(":");
			assert.ok(text.includes(location), "missing " + location + " in " + text);
			if (e.destination) assert.ok(text.includes(location + " CALLS " + e.reason + " (" + e.destination + ")"));
		}
	}
}
