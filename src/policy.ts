import type { Diagnostic } from "./model.ts";
import { parseDocument, structure } from "./policy/document.ts";
import { semantics } from "./policy/semantics.ts";

export { alternatives, policySchema, type Policy, type Selector, type Constraint } from "./policy/schema.ts";
export { declaration, defaultRelationships, canOriginate, canReceive } from "./policy/semantics.ts";

export function validate(bytes: Buffer, diagnostics: Diagnostic[]) {
	const raw = parseDocument(bytes, diagnostics);
	const version = typeof raw === "object" && raw && "version" in raw && raw.version === 1 ? 1 : null;
	const policy = raw === undefined ? undefined : structure(raw, diagnostics);
	if (policy) semantics(policy, diagnostics);
	return { version, policy: diagnostics.some((d) => d.severity === "error") ? undefined : policy };
}
