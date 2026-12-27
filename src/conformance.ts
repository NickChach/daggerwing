import type { Bindings } from "./mapping.ts";
import type { Evaluation, Graph } from "./model.ts";
import type { Policy } from "./policy.ts";
import { cycles } from "./conformance/cycles.ts";
import { direct } from "./conformance/direct.ts";
import { evidence } from "./conformance/evidence.ts";

export function check(policy: Policy, root: string, graph: Graph, bindings: Bindings): Evaluation[] {
	const index = evidence(root, graph, bindings);
	return policy.constraints.map((rule) => {
		const { violations, unresolved, partial, applicable } = rule.type === "acyclic"
			? cycles(rule, policy, index)
			: direct(rule, policy, index);
		return {
			constraint: rule.id,
			severity: rule.severity ?? "error",
			description: rule.description,
			rationale: rule.rationale,
			status: violations.length ? "violated" : partial ? "indeterminate" : applicable ? "satisfied" : "not-applicable",
			partial,
			unresolved,
			violations,
		};
	});
}
