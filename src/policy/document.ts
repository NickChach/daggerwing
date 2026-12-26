import type { z } from "zod";
import { policySchema } from "./schema.ts";
import type { Diagnostic } from "../model.ts";

function pointer(keys: PropertyKey[]) {
	return keys.map((k) => "/" + String(k).replaceAll("~", "~0").replaceAll("/", "~1")).join("");
}

// Inspect tokens before object construction discards repeated keys. JSON.parse
// remains the grammar authority, including for escapes in individual strings.
function integrity(text: string): Diagnostic | undefined {
	const stack: { keys?: Set<string>; key: string | number }[] = [];
	const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\],]/g;
	for (const match of text.matchAll(tokens)) {
		const token = match[0],
			parent = stack.at(-1);
		if (token === "{" || token === "[") stack.push(token === "{" ? { keys: new Set(), key: "" } : { key: 0 });
		else if (token === "}" || token === "]") stack.pop();
		else if (token === ",") {
			if (parent && typeof parent.key === "number") parent.key++;
		} else {
			const value: string = JSON.parse(token);
			const isKey = parent?.keys && /^[ \t\r\n]*:/.test(text.slice(match.index + token.length));
			if (isKey) parent.key = value;
			const duplicate = isKey && parent.keys!.has(value);
			if (duplicate || !value.isWellFormed()) {
				const lines = text.slice(0, match.index).split(/\r\n?|\n/);
				return {
					stage: "parse",
					severity: "error",
					code: duplicate ? "DUPLICATE_KEY" : "INVALID_ENCODING",
					message: duplicate ? "Duplicate JSON property." : "Unpaired Unicode surrogate.",
					path: pointer(stack.map((s) => s.key)),
					line: lines.length,
					column: lines.at(-1)!.length + 1,
				};
			}
			if (isKey) parent.keys!.add(value);
		}
	}
}
// Decimal one has exactly one significant digit. Its exponent must move
// that digit to the units position, even when Number rounds a neighbour to 1.
function exactlyOne(token: string) {
	const [mantissa, exponent = "0"] = token.split(/[eE]/);
	const [whole, fraction = ""] = mantissa.split(".");
	const digits = whole + fraction;
	return /^0*10*$/.test(digits) && Number(exponent) === digits.indexOf("1") + 1 - whole.length;
}

export function parseDocument(bytes: Buffer, diagnostics: Diagnostic[]): unknown {
	let text: string;
	try {
		text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
	} catch {
		diagnostics.push({ stage: "parse", code: "INVALID_ENCODING", severity: "error", message: "Expected UTF-8 input." });
		return;
	}
	try {
		const problem = integrity(text);
		if (problem) {
			diagnostics.push(problem);
			return;
		}
		const rounded = new WeakSet<object>();
		const document = JSON.parse(
			text,
			function (this: object, key: string, value: unknown, context?: { source?: string }) {
				if (key === "version" && value === 1 && context?.source && !exactlyOne(context.source)) rounded.add(this);
				return value;
			},
		);
		if (rounded.has(document)) {
			diagnostics.push({
				stage: "structure",
				code: "UNSUPPORTED_VERSION",
				severity: "error",
				path: "/version",
				message: "The version must equal 1 exactly.",
			});
			return;
		}
		return document;
	} catch (e) {
		diagnostics.push({ stage: "parse", code: "INVALID_JSON", severity: "error", message: (e as Error).message });
	}
}
// Zod records skip __proto__ when copying keys. No v1 object permits
// that property, so reject it on the decoded input before validating maps.
function checkKeys(raw: unknown, diagnostics: Diagnostic[]) {
	const pending: [unknown, string][] = [[raw, ""]];
	while (pending.length) {
		const [value, path] = pending.pop()!;
		if (!value || typeof value !== "object") continue;
		for (const [key, child] of Object.entries(value)) {
			const next = path + pointer([key]);
			if (key === "__proto__")
				diagnostics.push({
					stage: "structure",
					code: "UNKNOWN_PROPERTY",
					severity: "error",
					path: next,
					message: "Unknown property " + key + ".",
				});
			else if (child && typeof child === "object") pending.push([child, next]);
		}
	}
}

// Union errors have paths relative to their branch. Select the matching
// object shape so a bad selector or relationship points to the exact field.
function details(issue: z.core.$ZodIssue, raw: unknown): z.core.$ZodIssue[] {
	if (issue.code !== "invalid_union") return [issue];
	const value = issue.path.reduce<unknown>((v, key) => (v as Record<PropertyKey, unknown>)?.[key], raw);
	if (!value || typeof value !== "object") return [issue];
	const field = issue.path.at(-1);
	let branch: number;
	if (Array.isArray(value)) {
		// Only the list branch of Choice can report errors at an item index.
		const items = issue.errors.find((errors) => errors.some((e) => typeof e.path[0] === "number"));
		return items?.map((e) => ({ ...e, path: [...issue.path, ...e.path] })) ?? [issue];
	}
	if (field === "from" || field === "to") branch = "all" in value ? 0 : 1;
	else if (issue.path.at(-2) === "relationships") branch = "kind" in value && value.kind === "IMPORTS" ? 2 : 1;
	else return [issue];
	const nested = issue.errors[branch];
	return nested?.length ? nested.flatMap((e) => details({ ...e, path: [...issue.path, ...e.path] }, raw)) : [issue];
}
export function structure(raw: unknown, diagnostics: Diagnostic[]) {
	checkKeys(raw, diagnostics);
	if (diagnostics.length) return;
	const result = policySchema.safeParse(raw);
	if (result.success) return result.data;
	for (const issue of result.error.issues.flatMap((issue) => details(issue, raw))) {
		const [field, index] = issue.path;
		const constraint =
			field === "constraints" && typeof index === "number"
				? (raw as { constraints?: { id?: unknown }[] }).constraints?.[index]?.id
				: undefined;
		const base = {
			stage: "structure",
			severity: "error",
			...(typeof constraint === "string" ? { constraint } : {}),
		} as const;
		if (issue.code === "unrecognized_keys") {
			for (const key of issue.keys)
				diagnostics.push({
					...base,
					code: "UNKNOWN_PROPERTY",
					message: "Unknown property " + key + ".",
					path: pointer([...issue.path, key]),
				});
		} else {
			const unsupported = field === "version" && typeof (raw as { version: unknown }).version === "number";
			diagnostics.push({
				...base,
				code: unsupported ? "UNSUPPORTED_VERSION" : "INVALID_VALUE",
				path: pointer(issue.path),
				message: issue.message,
			});
		}
	}
}
