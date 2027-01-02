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
	project?: string;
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
// Missing paths have only conditional policy facts, never an inventory entry.
export type FileBinding = {
	ownership: Ownership | null;
	classifications: Record<string, Classification>;
	possibleOnly?: true;
};
export type FileRecord = FileBinding & {
	file: string;
	sourceId?: string;
	scope: "governed" | "outside-root" | "excluded" | "not-included";
	declarations: string[];
};

export type Location = { file: string; line: number; column: number };
export type ImportKind = "runtime" | "type-only" | "side-effect" | "dynamic" | "require";
export type Evidence = Location & {
	endLine?: number;
	endColumn?: number;
	import?: { resolution: string; kind: ImportKind; specifier: string };
};
export const signatureOrigins = ["standard-library", "node-builtin", "external-dependency", "project-local"] as const;
export const callDestinations = [...signatureOrigins, "dynamic", "unknown"] as const;
export const callBases = [
	"global-binding", "value-binding", "module-export", "receiver", "factory-result", "parameter", "computed-access",
	"ambiguous-receiver", "ambiguous-binding", "unindexed-declaration", "runtime-value",
] as const;
type Provider = { module?: string; package?: string };
export type CallSignature = Location & Provider & {
	origin: (typeof signatureOrigins)[number];
	kind: string;
	name?: string;
};
type CallEvidence = Provider & {
	basis: (typeof callBases)[number];
	global?: string;
	wellKnownSymbol?: string;
	declaration?: Location;
	signature?: CallSignature;
	signatureCandidates?: CallSignature[];
};
export type CallImplementation = {
	basis: "return-values" | "parameter-suppliers" | "conditional" | "value-binding";
	resolution: "resolved" | "alternatives" | "partial" | "unknown";
	exhaustive: boolean;
	candidates: (Location & { id: string })[];
	limitations?: string[];
};
export type CallRange = Location & { from?: string; endLine: number; endColumn: number };
export function callKey(site: CallRange) {
	return JSON.stringify([site.file, site.line, site.column, site.endLine, site.endColumn, site.from]);
}
// A top-level call may omit its caller while the implementation group
// names the file. Declaration IDs remain distinct even at the same range.
export function implementationKey(site: CallRange, nodes: ReadonlyMap<string, { kind: Kind }>) {
	const caller = site.from && nodes.get(site.from);
	const topLevel = caller ? caller.kind === "file" : site.from === "file:" + site.file;
	return callKey(topLevel ? { ...site, from: undefined } : site);
}
export type Unresolved = Location & { from?: string } & (
	| { kind: "IMPORTS"; importKind: ImportKind; reason: string; specifier?: string }
	| {
		kind: "CALLS";
		reason: string;
		endLine: number;
		endColumn: number;
		destination: (typeof callDestinations)[number];
		evidence?: CallEvidence;
		implementation?: CallImplementation;
	}
);

export type Graph = {
	configPath: string;
	sourceFiles: string[];
	nodes: { id: string; kind: Kind; name: string; file?: string; line?: number; column?: number }[];
	edges: { from: string; to: string; kind: Relationship; evidence: Evidence[] }[];
	unresolved?: Unresolved[];
	callImplementations?: (CallRange & CallImplementation)[];
	diagnostics?: {
		code: string;
		message: string;
		severity: "warning" | "error";
		file?: string;
		line?: number;
		column?: number;
	}[];
};

export type InventoryGaps = { unbounded: boolean; missing: Set<string> };

export type ProjectAnalysis = {
	project: string;
	pointer: string;
	diagnostics: Diagnostic[];
} & ({ status: "success"; graph: Graph; gaps: InventoryGaps } | { status: "operational-error"; graph?: never });

export type Analysis = {
	consistency: { input: "live"; commonSnapshot: "unverified" };
	projects: ProjectAnalysis[];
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

export type SourceMembership = {
	project: string;
	identity: "unique" | "collision";
	sourceIds: string[];
};

export type ArchitecturalFile = FileBinding & {
	file: string;
	scope: FileRecord["scope"];
	projects: SourceMembership[];
	policyOwnership: Ownership | null;
};

export type Destination = FileBinding & {
	file: string;
	state: "governed" | "outside-governance" | "undetermined";
	gapProjects: string[];
};

export type ProjectBindings = {
	bySource: ReadonlyMap<string, FileRecord>;
	members: MappingResult["members"];
	gaps: InventoryGaps;
	destination: (nodeId: string, site: Evidence) => Destination | undefined;
};

export type SharedMapping = {
	files: ArchitecturalFile[];
	projects: ReadonlyMap<string, ProjectBindings>;
	members: MappingResult["members"];
	classifications: MappingResult["classifications"];
	summary: MappingResult["summary"] & {
		sourceMemberships: number;
		sharedFiles: number;
		coverage: "complete" | "partial";
	};
	diagnostics: Diagnostic[];
};

export type Endpoint = { id: string; kind: Kind; name: string; path?: string; record?: FileRecord };
export type Occurrence = { source: Endpoint; target: Endpoint; kind: Relationship; site: Evidence };
export type ComponentEdge = { from: string; to: string; evidence: Occurrence[] };
export type Cycle = { members: string[]; edges: ComponentEdge[]; witness: ComponentEdge[] };
export type Evaluation = {
	constraint: string;
	severity: "warning" | "error";
	status: "violated" | "indeterminate" | "not-applicable" | "satisfied";
	partial: boolean;
	unresolved: Unresolved[];
	violations: (Occurrence | Cycle)[];
	description?: string;
	rationale?: string;
};

export type Command = "validate" | "inspect" | "check";
export type Status = "success" | "failed" | "invalid-specification" | "indeterminate" | "operational-error";
