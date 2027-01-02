import type { Diagnostic } from "./model.ts";
import { parseDocument, structure } from "./policy/document.ts";
import { semantics } from "./policy/semantics.ts";

export { alternatives, policySchema, type Policy, type Selector, type Constraint } from "./policy/schema.ts";
export { normal, declaration, defaultRelationships, canOriginate, canReceive } from "./policy/semantics.ts";

export function validate(bytes: Buffer, diagnostics: Diagnostic[]) {
	const raw = parseDocument(bytes, diagnostics);
	const version = typeof raw === "object" && raw && "version" in raw && raw.version === 1 ? 1 : null;
	const policy = raw === undefined ? undefined : structure(raw, diagnostics);
	const selection = policy && semantics(policy, diagnostics);
	if (!policy || !selection || diagnostics.some((d) => d.severity === "error"))
		return { version, policy: undefined, selection: undefined };
	return { version, policy, selection };
}
