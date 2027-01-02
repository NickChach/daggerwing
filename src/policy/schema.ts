import { z } from "zod";
import { elementKinds, relationshipKinds } from "../model.ts";

const text = z.string().regex(/[^ \t\r\n]/);
const id = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
// A leading ./ is permitted exactly once. Embedded ** is invalid even in a pattern.
const pattern = z
	.string()
	.regex(
		/^(?:\.\/)?(?![A-Za-z]:|\.\.?($|\/)|[\s\S]*\/\.\.?($|\/)|[\s\S]*(?:[^/]\*\*|\*\*[^/]))[^/\\\x00]+(?:\/[^/\\\x00]+)*$/,
	);
const path = z
	.string()
	.regex(/^(?:\.\/)?(?![A-Za-z]:|\.\.?($|\/)|[\s\S]*\/\.\.?($|\/))[^/\\\x00*?]+(?:\/[^/\\\x00*?]+)*$/);
const list = <T extends z.ZodType>(value: T) => z.array(value).min(1);
const choice = <T extends z.ZodType>(value: T) => z.union([value, list(value)]);
const map = <T extends z.ZodType>(value: T) => z.record(id, value);
const nonempty = <T extends z.ZodType<Record<string, unknown>>>(value: T) =>
	value.refine((v) => Object.keys(v).length > 0, "Expected a non-empty object").meta({ minProperties: 1 });
const exclude = z.array(pattern).optional();
const description = text.optional();
const patterns = { include: list(pattern), exclude };
const dimension = z.strictObject({
	values: nonempty(map(z.strictObject(patterns))),
	requiredFor: z.strictObject({ component: choice(id).optional(), exclude }).optional(),
});
const entry = z.strictObject({ component: id, entryPoints: list(path), description });
const elements = z.enum(elementKinds);
const selector = z.union([
	z.strictObject({ all: z.literal(true) }),
	nonempty(
		z.strictObject({
			component: choice(id).optional(),
			classification: nonempty(map(choice(id))).optional(),
			file: choice(pattern).optional(),
			kind: choice(elements).optional(),
			name: choice(text).optional(),
			package: choice(text).optional(),
		}),
	),
]);
const relationship = z.enum(relationshipKinds);
const relationships = list(
	z.union([
		relationship,
		z.strictObject({ kind: relationship.exclude(["IMPORTS"]) }),
		z.strictObject({
			kind: z.literal("IMPORTS"),
			importKind: choice(z.enum(["type-only", "runtime", "side-effect", "dynamic", "require"])).optional(),
		}),
	]),
).optional();
const common = { id, description, rationale: text.optional(), severity: z.enum(["warning", "error"]).optional() };
const scope = z.enum(["all", "internal", "external", "cross-component"]);
const pair = { ...common, from: selector, to: selector, relationships };
const constraint = z.discriminatedUnion("type", [
	z.strictObject({ ...pair, type: z.literal("forbid"), scope: scope.optional() }),
	z.strictObject({ ...pair, type: z.literal("allow-only"), scope }),
	z.strictObject({ ...common, type: z.literal("access-through"), from: selector, interface: id }),
	z.strictObject({ ...common, type: z.literal("acyclic"), components: list(id).optional(), relationships }),
]);
const document = z.strictObject({
	version: z.literal(1),
	$schema: text.optional(),
	name: text.optional(),
	description,
	project: path.optional(),
	projects: list(path).optional(),
	scope: z
		.strictObject({
			include: list(pattern).optional(),
			exclude,
			unassigned: z.enum(["error", "warning", "ignore"]).optional(),
		})
		.optional(),
	components: nonempty(map(z.strictObject({ ...patterns, description }))),
	classifications: map(dimension).optional(),
	interfaces: map(entry).optional(),
	constraints: z.array(constraint),
});

// Zod cannot round-trip JSON Schema's "not". Keep both alternatives closed
// so its intersection with the document also rejects unknown top-level keys.
export const policySchema = document.refine((p) => p.project === undefined || p.projects === undefined, {
	path: ["projects"],
	message: "Choose either /project or /projects.",
}).meta({
	anyOf: ["project", "projects"].map((excluded) => ({
		type: "object",
		properties: Object.fromEntries(Object.keys(document.shape).map((key) => [key, key !== excluded])),
		additionalProperties: false,
	})),
});
export type Policy = z.infer<typeof policySchema>;
export type Selector = z.infer<typeof selector>;
export type Constraint = z.infer<typeof constraint>;
export function alternatives<T>(value: T | T[]): T[] {
	return Array.isArray(value) ? value : [value];
}
