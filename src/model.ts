export const declarations = [
	"function",
	"class",
	"interface",
	"type-alias",
	"enum",
	"enum-member",
	"variable",
	"method",
	"property",
] as const;
export const elementKinds = ["file", "package", ...declarations, "ipc-handler", "ipc-channel", "ipc-bridge"] as const;
export type Kind = (typeof elementKinds)[number];
export const relationshipKinds = [
	"IMPORTS",
	"CALLS",
	"TYPE_DEPENDS_ON",
	"EXTENDS",
	"IMPLEMENTS",
	"READS",
	"WRITES",
	"REFERENCES",
	"RENDERS",
	"IPC",
	"TESTS",
] as const;
export type Relationship = (typeof relationshipKinds)[number];

export const stages = ["invocation", "parse", "structure", "semantics", "analysis", "binding"] as const;
export type Diagnostic = {
	stage: (typeof stages)[number];
	code: string;
	severity: "info" | "warning" | "error";
	message: string;
	path?: string;
	file?: string;
	line?: number;
	column?: number;
	constraint?: string;
	dimension?: string;
	interface?: string;
	candidates?: string[];
	coverageGap?: true;
	origin?: unknown;
};
export function compare(a: string, b: string) {
	const left = a[Symbol.iterator](),
		right = b[Symbol.iterator]();
	while (true) {
		const x = left.next(),
			y = right.next();
		if (x.done || y.done) return Number(!!y.done) - Number(!!x.done);
		if (x.value !== y.value) return x.value.codePointAt(0)! - y.value.codePointAt(0)!;
	}
}
export function ordered<T>(items: Record<string, T> = {}) {
	return Object.entries(items).sort(([a], [b]) => compare(a, b));
}

export type Ownership = { state: "assigned" | "unassigned" | "ambiguous" | "collision"; candidates: string[] };
export type Classification = {
	state: "assigned" | "absent" | "missing" | "ambiguous" | "undetermined";
	candidates: string[];
};
export type FileRecord = {
	file: string;
	sourceId?: string;
	scope: "governed" | "outside-root" | "excluded" | "not-included";
	ownership: Ownership | null;
	classifications: Record<string, Classification>;
	declarations: string[];
};

// Only the fields consumed by mapping. Metalmark validates the full evidence at the boundary.
export type Graph = {
	configPath: string;
	sourceFiles: string[];
	nodes: { id: string; kind: Kind; name: string; file?: string }[];
	edges: { to: string; evidence: { import?: { resolution: string } }[] }[];
	diagnostics?: {
		code: string;
		message: string;
		severity: "warning" | "error";
		file?: string;
		line?: number;
		column?: number;
	}[];
};

export type MappingResult = {
	project: string;
	summary: { sourceFiles: number; governedFiles: number } & Record<`${Ownership["state"]}Files`, number>;
	files: FileRecord[];
	members: ReadonlyMap<string, string[]>;
	classifications: ({ id: string } & Record<Classification["state"], number>)[];
	interfaces: {
		id: string;
		component: string;
		entryPoints: { file: string; state: "bound" | "invalid" | "missing" | "planned" | "undetermined" }[];
	}[];
	selections: { constraint: string; side: "from" | "to"; matches: number; uncertain: number }[];
};

export type Command = "validate" | "inspect";
export type Status = "success" | "failed" | "invalid-specification" | "indeterminate" | "operational-error";
