import {
	compare, type ComponentEdge, type Diagnostic, type Endpoint, type Evaluation, type Location,
	type Occurrence, type Status, type Unresolved,
} from "../model.ts";

function endpoint({ id, kind, name, path, record }: Endpoint) {
	const owner = record?.ownership;
	return { id, kind, name, file: path, component: owner?.state === "assigned" ? owner.candidates[0] : undefined };
}

function location({ file, line, column }: Location) {
	return { file, line, column };
}

function occurrence({ source, target, kind, site }: Occurrence) {
	const form = site.import;
	return {
		...location(site), endLine: site.endLine, endColumn: site.endColumn, kind, from: source.id, to: target.id,
		import: form && { specifier: form.specifier, kind: form.kind, resolution: form.resolution },
	};
}

function step({ from, to, evidence }: ComponentEdge) {
	return { from, to, evidence: evidence.map(occurrence) };
}

function unresolved(site: Unresolved): Unresolved {
	const common = { ...location(site), from: site.from, reason: site.reason };
	return site.kind === "IMPORTS"
		? { ...common, kind: site.kind, importKind: site.importKind, specifier: site.specifier }
		: {
			...common, kind: site.kind, endLine: site.endLine, endColumn: site.endColumn,
			destination: site.destination, evidence: site.evidence, implementation: site.implementation,
		};
}

function findingsFor({ constraint, violations, severity }: Evaluation) {
	const common = { constraint, status: "violated", severity };
	return violations.map((v) => "members" in v
		? { ...common, members: v.members, edges: v.edges.map(step), witness: v.witness.map(step) }
		: {
			...common, relationship: v.kind, source: endpoint(v.source), target: endpoint(v.target),
			evidence: [occurrence(v)],
		});
}

export function checkFields(project: string, evaluations: Evaluation[]) {
	const ordered = evaluations.toSorted((a, b) => compare(a.constraint, b.constraint));
	const results = ordered.map((r) => ({
		constraint: r.constraint, severity: r.severity, status: r.status, coverage: r.partial ? "partial" : "complete",
		description: r.description, rationale: r.rationale, unresolved: r.unresolved.map(unresolved),
	}));
	return { project, results, findings: ordered.flatMap(findingsFor) };
}

function position(site: Location) {
	return [site.file, site.line, site.column].join(":");
}

export function humanReport(status: Status, diagnostics: Diagnostic[], report?: ReturnType<typeof checkFields>) {
	const lines = ["Daggerwing check — " + status];
	if (report) {
		let index = 0;
		for (const result of report.results) {
			lines.push("", result.constraint + " [" + result.severity + "] " + result.status + " (" + result.coverage + " coverage)");
			if (result.description) lines.push("  " + result.description);
			if (result.rationale) lines.push("  " + result.rationale);
			while (report.findings[index]?.constraint === result.constraint) {
				const f = report.findings[index++];
				if ("witness" in f) {
					lines.push("  Cycle involving " + f.members.join(", "));
					for (const edge of f.witness) {
						const site = edge.evidence[0];
						lines.push("  " + position(site) + " " + edge.from + " → " + edge.to + " (" + site.kind + ")");
					}
				} else {
					lines.push("  " + position(f.evidence[0]) + " " + f.source.id + " " + f.relationship + " " + f.target.id);
				}
			}
			for (const site of result.unresolved) {
				const detail = site.kind === "CALLS" ? " (" + site.destination + ")" : "";
				lines.push("  " + position(site) + " " + site.kind + " " + site.reason + detail);
			}
		}
	}
	for (const d of diagnostics) {
		const context = d.file ? [d.file, d.line, d.column].filter(Boolean).join(":") : d.path;
		lines.push([d.code, d.project, context, d.message].filter(Boolean).join(" "));
	}
	return lines.join("\n");
}
