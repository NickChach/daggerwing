import { graph } from "../harness.ts";

type FixtureNode = { id: string; name: string; kind: string; file: string; line?: number; column?: number };

export function inventory(files: string[]) {
	const nodes: FixtureNode[] = files.map(file => ({ id: file, name: file, kind: "file", file }));
	return { ...graph(files), nodes };
}

export function dependency(from: string, to: string) {
	return {
		from, to, kind: "IMPORTS",
		evidence: [{ file: from, line: 1, column: 8, import: {
			kind: "side-effect", resolution: "typescript", specifier: "./" + to,
		} }],
	};
}

export const callPolicy = {
	version: 1,
	components: { frontend: { include: ["frontend.ts"] }, backend: { include: ["backend.ts"] } },
	constraints: [{
		id: "calls", type: "forbid", relationships: ["CALLS"],
		from: { component: "frontend" }, to: { component: "backend", kind: "function" },
	}],
};
export const call = {
	kind: "CALLS", file: "frontend.ts", line: 2, column: 3, endLine: 2, endColumn: 7,
	reason: "no-local-target", destination: "dynamic",
};
export const failure = {
	code: "MISSING_SOURCE_MAPPING", file: "backend.ts", severity: "warning", message: "Backend mapping unavailable",
};
export function backend(state: "missing" | "empty" | "callable") {
	const data = inventory(["frontend.ts", "backend.ts"]);
	if (state === "callable") data.nodes.push({
		id: "refund", name: "refund", kind: "function", file: "backend.ts", line: 1, column: 1,
	});
	return { ...data, unresolved: [call], diagnostics: state === "missing" ? [failure] : [] };
}

export const cycle = { id: "cycles", type: "acyclic", relationships: ["IMPORTS"] };
export const importPolicy = {
	version: 1, components: { a: { include: ["a.ts"] }, b: { include: ["b.ts"] } },
	constraints: [cycle, {
		id: "direct", type: "forbid", relationships: ["IMPORTS"], from: { component: "a" }, to: { component: "b" },
	}],
};
export const unknown = {
	kind: "IMPORTS", file: "a.ts", line: 1, column: 8, importKind: "side-effect",
	specifier: "@platform/storage", reason: "unknown-package",
};
export const unresolved = { ...unknown, reason: "unresolved-module" };
export function conflicting(records: typeof unknown[]) {
	return { ...inventory(["a.ts", "b.ts"]), edges: [dependency("b.ts", "a.ts")], unresolved: records };
}
