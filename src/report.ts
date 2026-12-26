const stages = ["invocation", "parse", "structure", "semantics", "analysis", "binding"] as const;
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
export function diagnosticOrder(a: Diagnostic, b: Diagnostic) {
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
export function pointer(keys: PropertyKey[]) {
	return keys.map((k) => "/" + String(k).replaceAll("~", "~0").replaceAll("/", "~1")).join("");
}
