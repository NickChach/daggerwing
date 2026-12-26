import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { elements, relationship } from "./schema.ts";
import type { Diagnostic } from "./report.ts";

const name = z.string().min(1);
const coordinate = z.int().positive();
const location = { file: name, line: coordinate, column: coordinate };
const diagnostic = z.looseObject({
	code: name,
	severity: z.enum(["warning", "error"]),
	message: name,
	...z.object(location).partial().shape,
});
const node = z
	.looseObject({ id: name, kind: elements, name: z.string(), ...z.object(location).partial().shape })
	.refine((n) =>
		["package", "ipc-channel", "ipc-bridge"].includes(n.kind) ? n.file === undefined : n.file !== undefined,
	);
const evidence = z.looseObject({
	...location,
	import: z
		.looseObject({
			specifier: z.string(),
			kind: z.enum(["runtime", "type-only", "side-effect", "dynamic", "require"]),
			resolution: name,
		})
		.optional(),
});
const edge = z.looseObject({ from: name, to: name, kind: relationship, evidence: z.array(evidence).min(1) });
const graph = z
	.looseObject({
		configPath: name,
		sourceFiles: z.array(name),
		nodes: z.array(node),
		edges: z.array(edge),
		unresolved: z.array(z.looseObject({ ...location, kind: relationship, reason: name })),
		diagnostics: z.array(diagnostic).optional(),
	})
	.refine((g) => {
		const ids = new Set(g.nodes.map((n) => n.id));
		return ids.size === g.nodes.length && g.edges.every((e) => ids.has(e.from) && ids.has(e.to));
	});
export type Graph = z.infer<typeof graph>;

export function analyse(project: string, diagnostics: Diagnostic[]): Graph | undefined {
	// Resolve the package from Daggerwing, never the analysed project's PATH.
	const require = createRequire(import.meta.url);
	const manifest = require.resolve("metalmark/package.json");
	const executable = resolve(dirname(manifest), require(manifest).bin.metalmark);
	const child = spawnSync(executable, ["-graph", "-include-unresolved", "-project", project], {
		maxBuffer: 256 * 1024 * 1024,
	});
	if (child.stderr?.length) process.stderr.write(child.stderr);
	if (child.error || child.status !== 0) {
		diagnostics.push({
			stage: "analysis",
			severity: "error",
			code: "ANALYSIS_FAILED",
			message: child.error?.message ?? "Metalmark exited with " + (child.status ?? child.signal) + ".",
		});
		return;
	}
	try {
		const json = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(child.stdout));
		const report = graph.parse(json);
		if (resolve(report.configPath) !== resolve(project)) throw new Error("Unexpected Metalmark project.");
		return report;
	} catch (error) {
		diagnostics.push({
			stage: "analysis",
			severity: "error",
			code: "INVALID_OUTPUT",
			message: "Unusable Metalmark graph: " + (error as Error).message,
		});
	}
}
