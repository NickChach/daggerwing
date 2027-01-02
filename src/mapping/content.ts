import type { FileBinding, FileRecord, Graph } from "../model.ts";
import { rebase } from "./paths.ts";

// Metalmark reports disabled or failed content mapping separately from missing
// inventory. The file can still be owned while its declarations and outgoing evidence are missing.
const mapperFailures = new Set([
	"TS18068", "TS18099", "TS18069", "TS18073", "TS18081", "TS18082", "TS18083",
	"vue6", "vue7", "MISSING_SOURCE_MAPPING",
]);

// Metalmark reports diagnostic codes without a parser phase. Limit this to
// syntax failures that can swallow source text or disrupt parser recovery.
const parseFailures = new Set([
	"TS1002", "TS1003", "TS1005", "TS1010", "TS1109", "TS1127", "TS1128",
	"TS1136", "TS1160", "TS1161", "TS1381", "TS17002", "TS17008", "TS17014", "TS17015",
]);

export function contentGaps(
	root: string, g: Graph, bySource: Map<string, FileRecord>,
	inventory: { missing: Set<string>; unbounded: boolean },
	possibleBinding: (path: string) => FileBinding | undefined,
) {
	const files = new Set<FileRecord>();
	const absent = new Set(inventory.missing);
	let unbounded = inventory.unbounded;
	for (const diagnostic of g.diagnostics ?? []) {
		if (!mapperFailures.has(diagnostic.code) && !parseFailures.has(diagnostic.code)) continue;
		const record = diagnostic.file && bySource.get(diagnostic.file);
		if (record) files.add(record);
		else if (diagnostic.file) absent.add(rebase(root, g.configPath, diagnostic.file));
		else unbounded = true;
	}
	// Preserve the path even when inventory supplies no architectural binding.
	const localTargets = new Map<string, { path: string; record?: FileRecord }>();
	for (const site of g.unresolved ?? []) {
		if (site.kind !== "CALLS" || site.destination !== "project-local" || !site.evidence?.declaration) continue;
		const file = site.evidence.declaration.file;
		const record = bySource.get(file);
		localTargets.set(file, { path: record?.file ?? rebase(root, g.configPath, file), record });
	}
	// These possibilities never enter the inventory, member lists or selector counts.
	const missing = [...absent].map(path => ({ path, record: possibleBinding(path) }));
	const regions = Array.from(files, record => ({ path: record.file, record }));
	const callTargets = [...regions, ...localTargets.values(), ...missing];
	return { files, unbounded, inventoryUnbounded: inventory.unbounded, localTargets, missing, callTargets };
}
