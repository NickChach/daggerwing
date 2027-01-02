import { agreement, evaluate, normal } from "../mapping.ts";
import { elementKinds, type Endpoint, type FileBinding, type Occurrence, type Ownership, type Unresolved } from "../model.ts";
import { alternatives, canOriginate, canReceive, type Constraint, type Policy, type Selector } from "../policy.ts";
import { relationships, type EvidenceIndex } from "./evidence.ts";

type Rule = Exclude<Constraint, { type: "acyclic" }>;
type Truth = boolean | undefined;
function and(...tests: Truth[]): Truth {
	return tests.includes(false) ? false : tests.includes(undefined) ? undefined : true;
}
function not(value: Truth) {
	return value === undefined ? undefined : !value;
}

function scopeOf(scope: string | undefined, source: Endpoint, target: { kind: Endpoint["kind"]; record?: FileBinding }): Truth {
	if (scope === "external") return target.kind === "package";
	if (!scope || scope === "all") return true;
	const a = source.record?.ownership, b = target.record?.ownership;
	if (!a || !b) return false;
	if (a === b) return scope === "internal";
	if (!a.candidates.length || !b.candidates.length) return undefined;
	if (!a.candidates.some((id) => b.candidates.includes(id))) return scope === "cross-component";
	if (a.state !== "assigned" || b.state !== "assigned") return undefined;
	return scope === "internal";
}

// A violation requires the source selector to match. For a target in that
// same file, only owners compatible with that assumption remain possible.
function targetMatches(from: Selector, source: Endpoint, to: Selector, target: Parameters<typeof evaluate>[1]) {
	const record = target.record;
	const owner = record?.ownership;
	if (!owner || record !== source.record || owner.state === "assigned" ||
		!("component" in from && from.component) || !("component" in to && to.component))
		return evaluate(to, target);

	const selected = alternatives(from.component);
	const candidates = owner.candidates.length ? owner.candidates.filter(id => selected.includes(id)) : selected;
	if (!candidates.length) return false;
	const { component, ...filters } = to;
	return and(agreement({ ...owner, candidates }, alternatives(component)), evaluate(filters, target));
}

function predicate(rule: Rule, policy: Policy) {
	if (rule.type === "access-through") {
		const api = policy.interfaces![rule.interface];
		const entries = new Set(api.entryPoints.map(normal));
		return (source: Endpoint, target: Endpoint): Truth => {
			if (!target.record?.ownership || source.record === target.record || entries.has(target.path!)) return false;
			return and(not(agreement(source.record!.ownership!, [api.component])),
				agreement(target.record.ownership, [api.component]));
		};
	}
	return (source: Endpoint, target: Endpoint): Truth => {
		const match = targetMatches(rule.from, source, rule.to, target);
		return and(scopeOf(rule.scope, source, target), rule.type === "forbid" ? match : not(match));
	};
}

// An unindexed local declaration can identify a file without identifying
// a graph node. Apply known file predicates and leave its name and kind open.
const callTargets = elementKinds.filter((kind) => canReceive(kind, "CALLS"));
function localCallGap(rule: Rule, source: Endpoint, file: { path?: string; record?: FileBinding }) {
	if (rule.type === "access-through" || scopeOf(rule.scope, source, { kind: "file", record: file.record }) === false) return false;
	if ("all" in rule.to) return rule.type === "forbid";
	const { name, ...selector } = rule.to;
	return callTargets.some((kind) => {
		const match = targetMatches(rule.from, source, selector, { ...file, kind });
		return rule.type === "forbid" ? match !== false : match !== true || name !== undefined;
	});
}

// A package of unknown identity can match an exact package selector, but never a file selector.
function unknownTarget(selector: Selector, kind: "file" | "package", owner?: string): Truth {
	if ("all" in selector) return true;
	if (selector.kind && !alternatives(selector.kind).includes(kind)) return false;
	if (selector.name) return false;
	if (kind === "package") {
		if (selector.file || selector.component || selector.classification) return false;
		return selector.package ? undefined : true;
	}
	if (selector.package) return false;
	if (selector.component && owner && !alternatives(selector.component).includes(owner)) return false;
	return selector.file || (selector.component && !owner) || selector.classification ? undefined : true;
}

function importGap(rule: Rule, policy: Policy, source: Endpoint, site: Unresolved) {
	const external = site.reason === "unknown-package";
	if (rule.type === "access-through") {
		const { component } = policy.interfaces![rule.interface];
		return !external && agreement(source.record!.ownership!, [component]) !== true;
	}
	const couldReject = (kind: "file" | "package", owner?: string) => {
		const match = unknownTarget(rule.to, kind, owner);
		return rule.type === "forbid" ? match !== false : match !== true;
	};
	if (rule.scope === "external") return couldReject("package");
	if (rule.scope === "internal" || rule.scope === "cross-component") {
		if (external) return false;
		const owner = source.record!.ownership!;
		const internal = rule.scope === "internal";
		return Object.keys(policy.components).some((id) => {
			if (owner.candidates.length && !owner.candidates.some((from) => (from === id) === internal)) return false;
			return couldReject("file", id);
		});
	}
	return (!external && couldReject("file")) || couldReject("package");
}

function missingSource({ files, missing, unbounded }: EvidenceIndex["bindings"]["content"], selector: Selector) {
	if (unbounded) return true;
	// The missing region may contain any eligible caller. Only file predicates can exclude it.
	const filters = "all" in selector ? selector : {
		component: selector.component, classification: selector.classification, file: selector.file,
	};
	for (const record of files) {
		if (record.ownership && evaluate(filters, { kind: "file", path: record.file, record }) !== false) return true;
	}
	return missing.some(({ path, record }) => record && evaluate(filters, { kind: "file", path, record }) !== false);
}

export function direct(rule: Rule, policy: Policy, index: EvidenceIndex) {
	const { kinds, matches } = relationships(rule);
	const rejects = predicate(rule, policy);
	const violations: Occurrence[] = [];
	const unresolved: Unresolved[] = [];
	let partial = missingSource(index.bindings.content, rule.from);
	const selectedKinds = [...kinds];
	const sources = new Map<Endpoint, Truth>();
	for (const element of index.elements) {
		if (!element.record?.ownership || !selectedKinds.some((kind) => canOriginate(element.kind, kind))) continue;
		const selected = evaluate(rule.from, element);
		if (selected !== false) sources.set(element, selected);
	}
	for (const occurrence of index.occurrences) {
		const { source, target, kind, site } = occurrence;
		if (!sources.has(source) || !matches(kind, site.import?.kind)) continue;
		const decision = and(sources.get(source), rejects(source, target));
		if (decision) violations.push(occurrence);
		if (decision === undefined) partial = true;
	}
	// Calls from the same assigned owner share the same possible destinations.
	const callbacks = new Map<string | Ownership, boolean>();
	function callbackGap(source: Endpoint) {
		const owner = source.record!.ownership!;
		const key = owner.state === "assigned" ? owner.candidates[0] : owner;
		if (!callbacks.has(key)) {
			const observed = index.elements.some((e) => canReceive(e.kind, "CALLS") && rejects(source, e) !== false);
			const hidden = !observed && index.bindings.content.callTargets.some(file => localCallGap(rule, source, file));
			callbacks.set(key, observed || hidden);
		}
		return callbacks.get(key);
	}
	for (const { source, site, targetFile, candidates } of index.unresolved) {
		if (!matches(site.kind, site.kind === "IMPORTS" ? site.importKind : undefined)) continue;
		const unsupported = site.kind === "CALLS" && site.reason === "unsupported-scope";
		if (!sources.has(source) && !(unsupported && [...sources.keys()].some((s) => s.record === source.record))) continue;
		let relevant;
		if (site.kind === "IMPORTS") relevant = importGap(rule, policy, source, site);
		else if (candidates) relevant = candidates.some((target) => rejects(source, target) !== false);
		else if (site.destination === "project-local") {
			relevant = targetFile ? localCallGap(rule, source, targetFile)
				: index.elements.some((e) => e.kind === "file" && e.record && localCallGap(rule, source, e));
		} else relevant = callbackGap(source);
		if (relevant) unresolved.push(site);
	}
	return { violations, unresolved, partial: partial || unresolved.length > 0, applicable: sources.size > 0 };
}
