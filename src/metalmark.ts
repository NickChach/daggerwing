import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import {
	callBases, callDestinations, implementationKey, elementKinds, relationshipKinds, signatureOrigins, type Diagnostic, type Graph,
} from "./model.ts";

const name = z.string().min(1);
const coordinate = z.int().positive();
const location = { file: name, line: coordinate, column: coordinate };
function validRange(site: { line: number; column: number; endLine?: number; endColumn?: number }) {
	if (site.endLine === undefined || site.endColumn === undefined)
		return site.endLine === undefined && site.endColumn === undefined;
	return site.endLine > site.line || (site.endLine === site.line && site.endColumn > site.column);
}
const diagnostic = z.looseObject({
	code: name,
	severity: z.enum(["warning", "error"]),
	message: name,
	...z.object(location).partial().shape,
});
const node = z
	.looseObject({ id: name, kind: z.enum(elementKinds), name: z.string(), ...z.object(location).partial().shape })
	.refine((n) =>
		["package", "ipc-channel", "ipc-bridge"].includes(n.kind) ? n.file === undefined : n.file !== undefined,
	);
const importKind = z.enum(["runtime", "type-only", "side-effect", "dynamic", "require"]);
const site = { ...location, from: name.optional() };
const provider = { module: z.string().optional(), package: z.string().optional() };
const signature = z.object({
	...location, ...provider, origin: z.enum(signatureOrigins), kind: name, name: z.string().optional(),
});
const callEvidence = z.object({
	...provider,
	basis: z.enum(callBases),
	global: name.optional(),
	wellKnownSymbol: name.optional(),
	declaration: z.object(location).optional(),
	signature: signature.optional(),
	signatureCandidates: z.array(signature).min(1).optional(),
});
const unresolved = z.discriminatedUnion("kind", [
	z.looseObject({
		...site,
		kind: z.literal("IMPORTS"),
		importKind,
		specifier: z.string().optional(),
		reason: z.enum(["computed-specifier", "unresolved-module", "relative-path", "unknown-package"]),
	}),
	z.object({
		...site,
		kind: z.literal("CALLS"),
		endLine: coordinate,
		endColumn: coordinate,
		reason: z.enum(["unsupported-scope", "no-local-target"]),
		destination: z.enum(callDestinations),
		evidence: callEvidence.optional(),
	}).refine(validRange),
]);
const implementation = z.object({
	...site, endLine: coordinate, endColumn: coordinate,
	basis: z.enum(["return-values", "parameter-suppliers", "conditional", "value-binding"]),
	resolution: z.enum(["resolved", "alternatives", "partial", "unknown"]),
	exhaustive: z.boolean(),
	candidates: z.array(z.object({ id: name, ...location })),
	limitations: z.array(name).optional(),
}).refine((group) => {
	const count = group.candidates.length;
	if (!validRange(group)) return false;
	if (new Set(group.candidates.map((c) => c.id)).size !== count) return false;
	if (group.exhaustive) {
		return !group.limitations?.length && count > 0 && group.resolution === (count === 1 ? "resolved" : "alternatives");
	}
	return group.resolution === (count ? "partial" : "unknown");
});
const evidence = z.looseObject({
	...location,
	endLine: coordinate.optional(),
	endColumn: coordinate.optional(),
	import: z
		.looseObject({
			specifier: z.string(),
			kind: importKind,
			resolution: z.enum(["typescript", "relative-path", "mdx-declaration", "node-builtin"]),
		})
		.optional(),
}).refine(validRange);
const edge = z
	.looseObject({ from: name, to: name, kind: z.enum(relationshipKinds), evidence: z.array(evidence).min(1) })
	.refine((e) => e.evidence.every((site) => (e.kind === "IMPORTS") === (site.import !== undefined)));
const graph = z
	.looseObject({
		configPath: name,
		sourceFiles: z.array(name),
		nodes: z.array(node),
		edges: z.array(edge),
		unresolved: z.array(unresolved),
		callImplementations: z.array(implementation).optional(),
		diagnostics: z.array(diagnostic).optional(),
	})
	.refine((g) => {
		// Metalmark also analyses standalone MDX documents. Their file nodes
		// establish evidence origins without extending the compiler inventory.
		const files = new Set(g.sourceFiles);
		const fileNodes = new Set<string>();
		for (const n of g.nodes) {
			if (n.kind !== "file" || !n.file) continue;
			if (fileNodes.has(n.file)) return false;
			fileNodes.add(n.file);
			if (n.file.endsWith(".mdx")) files.add(n.file);
		}
		if (g.nodes.some((n) => n.kind !== "file" && n.file !== undefined && !files.has(n.file))) return false;
		const nodes = new Map(g.nodes.map((n) => [n.id, n]));
		if (nodes.size !== g.nodes.length) return false;
		const calls = new Set<string>();
		for (const group of g.callImplementations ?? []) {
			const key = implementationKey(group, nodes);
			if (calls.has(key) || !files.has(group.file)) return false;
			calls.add(key);
			if (group.from) {
				const caller = nodes.get(group.from);
				if (caller ? caller.file !== group.file : group.from !== "file:" + group.file) return false;
			}
			for (const candidate of group.candidates) {
				const target = nodes.get(candidate.id);
				if (!target || target.file !== candidate.file || target.line !== candidate.line ||
					target.column !== candidate.column || !["function", "method", "variable", "property", "class"].includes(target.kind)) return false;
			}
		}
		for (const edge of g.edges) {
			const source = nodes.get(edge.from), target = nodes.get(edge.to);
			if (!source || !target) return false;
			if (source.file !== undefined && !files.has(source.file)) return false;
			if (edge.kind === "IMPORTS") {
				if (source.kind !== "file" || (target.kind !== "file" && target.kind !== "package")) return false;
				if (edge.evidence.some((site) => site.file !== source.file)) return false;
			} else if (edge.evidence.some((site) => !files.has(site.file))) return false;
		}
		return g.unresolved.every((site) =>
			files.has(site.file) && (site.from === undefined || nodes.get(site.from)?.file === site.file),
		);
	});

export function analyse(
	project: string,
	diagnostics: Diagnostic[],
	forwardError: (data: Uint8Array) => void,
): Graph | undefined {
	// Resolve the package from Daggerwing, never the analysed project's PATH.
	const require = createRequire(import.meta.url);
	const manifest = require.resolve("metalmark/package.json");
	const executable = resolve(dirname(manifest), require(manifest).bin.metalmark);
	const child = spawnSync(executable, ["-graph", "-include-unresolved", "-project", project], {
		maxBuffer: 256 * 1024 * 1024,
	});
	if (child.stderr?.length) forwardError(child.stderr);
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
