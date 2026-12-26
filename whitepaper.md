# Daggerwing

## Architectural conformance and change analysis for TypeScript

**Technical whitepaper · Design draft · December 2026**

## Abstract

Daggerwing is a proposed open-source tool for architectural conformance and change analysis for TypeScript. Developers describe
architectural ownership, interfaces and constraints in a version-controlled `daggerwing.json` file. Daggerwing uses Metalmark's
compiler-resolved evidence to evaluate a TypeScript project, explain individual decisions and compare the architectural consequences of
alternative implementations. A human or AI coding agent can consult the same policy before editing and after producing a patch.

The central claim to test is that comparing **the meaning of dependencies across revisions** can reveal consequential changes that a review
of modified files or import paths alone would miss. The design also sets a limit on the conclusions a tool may draw when it cannot resolve a
dependency.

This paper describes a proposed first release. Metalmark capabilities discussed here were examined in version 0.6.1. Daggerwing syntax,
commands and reports are design examples. No Daggerwing implementation or performance results are claimed.

## 1. The architectural decision hidden in a change

Consider a commerce application. Orders may call Payments through its public entry point. The Payments application layer owns the refund
operation, including the decision to record an audit event. Only code inside Payments should call the provider adapter directly.

The consumer imports one operation.

```typescript
// src/orders/CancelOrder.ts
import { refund } from "../payments/index";

export async function cancelOrder(id: string) {
	await refund(id);
}
```

The entry point forwards the operation to the application layer.

```typescript
// src/payments/index.ts
export { refund } from "./application/refund";
```

The application function coordinates two operations.

```typescript
// src/payments/application/refund.ts
import { refundWithProvider } from "../infrastructure/provider";
import { recordRefund } from "./audit";

export async function refund(id: string): Promise<void> {
	await refundWithProvider(id);
	await recordRefund(id);
}
```

During a refactor, the entry point changes by one line. Assume the provider function has the same TypeScript signature.

```diff
-export { refund } from "./application/refund";
+export { refundWithProvider as refund } from "./infrastructure/provider";
```

The consumer still imports `refund` from the approved file. A test that checks only whether the provider receives the request may still
pass. The revised call bypasses the application function.

| Observation                          | Before               | After                |
| ------------------------------------ | -------------------- | -------------------- |
| File imported by Orders              | Payments entry point | Payments entry point |
| Declaration invoked by `cancelOrder` | `refund`             | `refundWithProvider` |
| Owning component of the callee       | Payments             | Payments             |
| Layer of the callee                  | Application          | Infrastructure       |
| Entry-point rule                     | Satisfied            | Satisfied            |
| Direct call restriction              | Satisfied            | Violated             |

This example illustrates why a component diagram alone can miss an architectural change. Both versions contain the same dependency from
Orders to Payments. The significant difference lies in which declaration receives the call.

The proposed finding is deliberately narrow. Daggerwing can identify a direct call to a prohibited implementation when Metalmark resolves
it. Establishing that every refund produces a durable audit event requires separate behavioural evidence. Even the original function could
fail between the two operations.

## 2. Architectural intent as an engineering artefact

Information hiding gives the team a reason to draw the Payments boundary. A change of payment provider should affect the adapter while
leaving order cancellation independent of the provider. Parnas's work on
[decomposing systems into modules](https://cse.hkust.edu.hk/~charlesz/comp610/paper/p1053-parnas.pdf) explains why decisions likely to
change are useful foundations for module boundaries.

The comparison method follows the tradition of
[software reflexion models](https://www.cs.ubc.ca/~murphy/papers/rm/reflexion_model_fse95.pdf). An architect supplies a high-level model and
a mapping from source elements to that model. An analyser supplies the observed implementation. Their comparison makes disagreements
inspectable.

Daggerwing adds a distinction that matters for enforcement. Permission for Orders to use Payments does not oblige Orders to do so. An absent
dependency is a violation only when a policy explicitly requires its existence. The first release concentrates on restrictions. Obligations
require additional semantics for empty selections and incomplete evidence.

A repeatable check of an architectural property is often called a _fitness function_. Running the same check on each change turns a design
decision into an ongoing engineering practice. A failed check is a reason to examine the implementation and the decision together. Either
may need revision.

### 2.1 Humans and coding agents

A repository guide can explain why a payment provider should remain replaceable. A coding agent also needs to determine which rules apply to
the file it is about to create, whether an existing function is available to it and whether its final patch affects other consumers. Reading
the guide alone cannot independently verify the result.

OpenAI's [account of agent-driven development](https://openai.com/index/harness-engineering/) describes the use of explicit dependency
directions and automated checks. That experience motivates a reusable tool. It does not establish that agents universally degrade
architecture or that Daggerwing will improve their performance.

Daggerwing therefore treats the human reviewer and the coding agent as consumers of the same evidence. Neither needs a model inference
service to obtain a decision.

## 3. Division of responsibilities

Metalmark analyses the implementation. Daggerwing interprets that analysis under a policy selected by the developer. The dependency runs in
one direction. Metalmark remains independently useful and has no knowledge of the architectural vocabulary in this paper.

```text
TypeScript project or Git snapshot                 daggerwing.json
                │                                         │
                ▼                                         ▼
          Metalmark CLI                         Specification validation
                │                                         │
                ▼                                         ▼
          JSON graph report                         Policy model
                │                                         │
                └───────────────────┬─────────────────────┘
                                    ▼
                       Ownership and classification
                                    │
                                    ▼
                           Constraint evaluation
                                    │
                                    ▼
                      Findings, evidence and coverage
```

Metalmark is a mandatory production dependency. Daggerwing invokes the installed executable as a subprocess and reads its JSON output. It
does not import Metalmark internals, require a library API or create a second TypeScript compiler project. Policy-only questions can be
answered without starting a compiler process.

The proposed implementation uses TypeScript, Node.js, ECMAScript modules and npm. Zod validates the specification and the portions of
Metalmark reports Daggerwing consumes. The specification schemas also provide the basis for a local JSON Schema for editors.
Cross-references and ownership require separate semantic checks.

The core operates on in-memory values. After installation, routine evaluation should require no network access, database, background service
or LLM. Live project analysis inherits the supported platform and runtime requirements of the installed Metalmark release.

## 4. The architectural model

An **element** is an identifiable file, declaration or package in the analysis. A **relationship** connects a source element to a target and
records how the analyser established that connection. A single relationship can have multiple source occurrences.

A **component** owns a set of implementation elements. Every fully mapped governed file has exactly one owner. Its declarations inherit that
owner. Importing, aliasing or re-exporting a declaration never transfers ownership.

A **classification** describes an independent characteristic of an element. A payment function can belong to Payments, occupy the
Infrastructure layer and execute in a Server environment. Each dimension has at most one value for a file. A policy can require a dimension
for a selected subset of files.

An **interface** names a component's approved entry points. A **boundary** follows from ownership. A resolved relationship between two
different owners crosses that boundary. The first release uses flat components. Independent classifications allow the same layer constraint
to govern many components without creating a component for each combination of business area and layer.

### 4.1 Mapping the implementation

The initial unit of analysis is one selected TypeScript project. Daggerwing begins with Metalmark's `sourceFiles` inventory. A file
containing only `export {};` can need an owner even when it contributes no declaration or dependency node.

Paths are rebased from the TypeScript configuration directory to the directory containing `daggerwing.json`. Matching uses case-sensitive,
slash-separated relative paths. A single `*` stays within a segment, `?` matches one character within a segment and a complete `**` segment
matches zero or more segments. Hidden names participate. Patterns match complete paths. Exclusion wins over inclusion regardless of
ordering.

Scope selects governed files from that inventory. Two matching owners constitute an error. An unassigned file produces a warning by default
and can fail strict mapping. Ignoring the warning does not turn an unknown owner into a known one. Files outside scope remain observable as
dependency targets. Files absent from the compiler project require a separate inventory if repository-wide coverage is claimed.

## 5. A proposed specification

The following example governs the two components in Section 1. It assumes their files are the only governed sources. It deliberately permits
the Payments entry point to forward operations while restricting the declarations that Orders can invoke.

```json
{
	"version": 1,
	"name": "Commerce",
	"project": "./tsconfig.json",
	"scope": {
		"include": ["src/orders/**", "src/payments/**"],
		"unassigned": "error"
	},
	"components": {
		"orders": { "include": ["src/orders/**"] },
		"payments": { "include": ["src/payments/**"] }
	},
	"classifications": {
		"layer": {
			"requiredFor": {
				"component": "payments",
				"exclude": ["src/payments/index.ts"]
			},
			"values": {
				"application": { "include": ["src/payments/application/**"] },
				"infrastructure": { "include": ["src/payments/infrastructure/**"] }
			}
		}
	},
	"interfaces": {
		"payments-api": {
			"component": "payments",
			"entryPoints": ["src/payments/index.ts"]
		}
	},
	"constraints": [
		{
			"id": "payments-entry",
			"type": "access-through",
			"from": { "component": "orders" },
			"interface": "payments-api"
		},
		{
			"id": "orders-provider-calls",
			"type": "forbid",
			"from": { "component": "orders" },
			"to": {
				"component": "payments",
				"classification": { "layer": "infrastructure" }
			},
			"relationships": ["CALLS"],
			"rationale": "Refunds must pass through the Payments application layer for auditing."
		},
		{
			"id": "orders-external-imports",
			"type": "allow-only",
			"scope": "external",
			"from": { "component": "orders" },
			"to": { "package": "node:crypto" },
			"relationships": ["IMPORTS"]
		},
		{
			"id": "business-cycles",
			"type": "acyclic",
			"components": ["orders", "payments"],
			"relationships": ["IMPORTS"]
		}
	]
}
```

The layer requirement prevents a new file under `src/payments/helpers/` from silently escaping classification. The entry point is
deliberately exempt. The external allowlist applies to resolved package imports originating in Orders. It says nothing about which packages
Payments may import.

The rationale explains the purpose of the call restriction. It has no executable meaning. The rule only covers direct resolved calls from
Orders to Payments infrastructure. A developer could still remove the audit call inside the application function without violating this
rule. That change belongs in a behavioural regression test.

## 6. Language semantics

### 6.1 Selectors

A selector identifies a set of elements. Distinct properties combine with logical AND. Multiple values of one property combine with logical
OR. Independent classification dimensions combine with AND. An element lacking a requested optional classification does not match it.

```json
{
	"component": ["orders", "payments"],
	"classification": { "layer": "application" },
	"kind": ["class", "function"]
}
```

This selects application-layer classes and functions owned by either Orders or Payments. A `file` pattern matches a file and declarations in
that file. A `name` matches an exact declaration name. A `package` matches the resolved package identity, which can group several authored
subpaths. The explicit universal selector `{"all": true}` matches the current universe and must appear alone.

An empty selector, an empty operand list and an unknown component or classification value are invalid. A valid source selector with no
current matches yields a visible _not applicable_ result. This supports describing a future component without reporting that its
unimplemented code has passed a check.

Endpoint kinds matter. A file import originates from a file, even if a class in that file consumes the import. A selector restricted to
classes cannot identify file-level import sources. The validator should reject combinations that are provably impossible and report
unexpectedly empty matches during binding.

### 6.2 Relationship selection

Daggerwing evaluates direct relationships by default. A list of relationship kinds selects their union. The proposed version 1 default for
general dependency rules comprises `IMPORTS`, `CALLS`, `TYPE_DEPENDS_ON`, `EXTENDS`, `IMPLEMENTS`, `READS`, `WRITES`, `REFERENCES` and
`RENDERS`. Specialised relationships such as `IPC` and `TESTS` require explicit selection. A future Metalmark release adding a kind must not
silently expand an existing policy.

An import filter can narrow the selection further.

```json
{
	"relationships": [
		{
			"kind": "IMPORTS",
			"importKind": ["runtime", "side-effect", "dynamic", "require"]
		}
	]
}
```

This excludes type-only imports. Metalmark can group several occurrences into one edge. Daggerwing evaluates each evidence record before
grouping findings for display. An ordinary import and a type-only import of the same module must remain distinguishable. The classification
describes source syntax. Whether a bundler retains an import is a different question.

### 6.3 Operators

For a candidate occurrence let _s_ be its source and _t_ its resolved target. First apply the source selector, relationship filter and
applicable scope. Then evaluate the operator.

| Operator         | Condition establishing a violation                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `forbid`         | The target matches `to`.                                                                                                      |
| `allow-only`     | The target falls outside `to` within the explicitly selected scope.                                                           |
| `access-through` | An incoming file import from a different owner resolves inside the interface's component but outside its listed entry points. |
| `acyclic`        | The selected component graph contains a directed cycle.                                                                       |

For `forbid`, scope defaults to `all`. For `allow-only`, the author must select a scope. The four choices are `all` for all qualifying
outgoing relationships, `internal` for the same owner, `cross-component` for different governed owners and `external` for resolved packages.
Missing ownership can make a decision indeterminate. A known out-of-scope file is distinct from a resolved external package.

`access-through` checks imports, including re-exports represented as imports. It places no restriction on relationships within the owning
component. An approved entry point does not grant another component permission to depend on it. A separate dependency rule may still
prohibit access.

For `acyclic`, project each qualifying relationship onto its owners, discard self-edges and retain both endpoints only when they belong to
the selected component set. Omitting the set selects all components. Report each cyclic strongly connected group with a concrete path and
source evidence for every step. Two independent declarations can create opposite dependencies between components without forming a
declaration-level cycle. The result describes component coupling and cannot establish recursive execution.

### 6.4 Composition and validation

Every applicable constraint must hold. Two allowlists governing the same candidates admit only their intersection. Declaration order and
pattern specificity never override a prohibition. Unaddressed relationships are unconstrained. An agent querying such a relationship should
be told that no relevant policy was found.

The proposed reader rejects duplicate JSON keys before ordinary parsing can discard them. Strict Zod schemas reject unknown properties and
malformed operators. Semantic validation checks unique rule IDs, supported language versions and references between declarations. Binding to
a project then checks ownership, required classifications and entry-point locations. A missing entry point in a planned component is an
implementation readiness finding. A reference to an undeclared interface is a specification error.

## 7. Evidence, uncertainty and reporting

A confirmed violation and incomplete coverage can coexist. The evaluator should retain both. For each applicable constraint, a confirmed
counterexample establishes a violation. If none is established and a known gap could change the answer, the result is indeterminate.
Otherwise the constraint is satisfied within the documented analysis scope. Invalid inputs and failed analysis are operational errors.

Consider a computed import in Orders.

```typescript
export function loadAdapter(moduleName: string) {
	return import(moduleName);
}
```

Metalmark can identify the source and report a `computed-specifier` without resolving the target. The target might be in Payments, so the
entry-point check cannot establish compliance at this site. This import alone does not affect a rule about writes to session state.
Likewise, an unverified relative path is evidence of an authored reference, not proof that its target exists.

An unresolved callback can have several possible destinations. Reporting every such call as a prohibited dependency would generate false
alarms. Suppressing every unresolved call would hide real uncertainty. The evaluation report must explain which missing facts could affect
which rules.

A proposed finding for the opening example follows.

```json
{
	"constraint": "orders-provider-calls",
	"status": "violated",
	"relationship": "CALLS",
	"source": {
		"component": "orders",
		"file": "src/orders/CancelOrder.ts",
		"name": "cancelOrder"
	},
	"target": {
		"component": "payments",
		"file": "src/payments/infrastructure/provider.ts",
		"name": "refundWithProvider"
	},
	"evidence": [{ "file": "src/orders/CancelOrder.ts", "line": 5 }]
}
```

The evidence location identifies the affected call in an unchanged file. A reviewer also needs the changed entry point to explain why
resolution changed. Where the reports establish only the endpoints, Daggerwing should identify the changed target and avoid inventing a
re-export chain.

Severity determines enforcement. A warning remains a finding. A strict CI run should block on confirmed errors, invalid inputs and relevant
indeterminate results, while distinguishing these outcomes in JSON. The human report and agent report should be projections of the same
evaluation.

## 8. Architectural change analysis

### 8.1 Obtaining comparable evidence

Metalmark's declaration impact report can legitimately contain no changed declarations for an import-only edit. Daggerwing needs a graph for
each endpoint. The following are existing Metalmark commands for comparing a committed project with a proposed patch.

```sh
metalmark -graph -revision HEAD -include-unresolved
metalmark -graph -base HEAD -patch proposal.patch -include-unresolved
```

The adapter should verify the resolved baseline tree against the patch's base tree. It should request the same project and analysis settings
for each endpoint. Metalmark also supports staged and working-tree snapshots, historical revisions and expanded graphs for supported virtual
refactoring experiments.

In a local Metalmark 0.6.1 fixture, a type-only import changed to an ordinary import in one patch and a side-effect import in another. The
graph evidence changed from `type-only` to `runtime` and `side-effect` respectively. A control patch editing only a function body preserved
`type-only`. The source, target and `IMPORTS` edge kind alone could not distinguish these cases. This verifies a prerequisite for
evaluation. Daggerwing's own verdicts remain to be tested.

### 8.2 Comparing findings

Let **F(P, S)** denote the findings obtained under policy **P** for snapshot **S**. Evaluate both snapshots under one explicitly chosen
policy. For comparable findings, the difference between the candidate and baseline sets gives introduced findings. The reverse difference
gives candidates for resolution. The intersection gives persistent findings.

A finding can be called resolved only when the candidate still supplies enough evidence to evaluate it. A disappearing edge accompanied by
an unresolved target may indicate lost coverage. Similarly, a newly visible violation may have existed in an incompletely analysed baseline.
Report uncertain comparisons separately.

Finding identity should include the constraint ID, relevant relationship kind, semantic endpoints and attributes that affect the rule. Line
numbers locate evidence but should not determine identity. Retain occurrence counts so a second illegal access cannot disappear into an
existing group. For cycles, compare the participating component edges as well as group membership. A moved or renamed declaration can appear
as a removal and an addition when its identity cannot be reconciled confidently.

An existing project can initially block newly introduced violations while retaining historical findings for review. Replacing one violation
with another must fail this check even when the total count is unchanged. Historical debt confers no general permission to repeat a
violation elsewhere.

### 8.3 Policy changes

A patch can also change the rules. Comparing the old implementation under the old policy with the new implementation under the new policy
conflates two decisions. The default review should apply the approved baseline policy to both implementations and disclose changes to the
specification separately. A reviewer can then hold the candidate implementation fixed and compare both policies to see which findings the
proposed policy would remove or introduce.

A local executable cannot ensure that a contributor runs it or preserves its configuration. Independent enforcement depends on how the
repository selects the approved policy and controls its review process.

## 9. Development workflow

The proposed CLI separates policy questions from implementation checks.

| Proposed command                                                    | Question                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------- |
| `daggerwing -validate`                                              | Is the specification internally consistent?                |
| `daggerwing -inspect`                                               | Which elements were mapped, and where is coverage missing? |
| `daggerwing -explain -file src/orders/CancelOrder.ts`               | Which decisions apply to this file?                        |
| `daggerwing -query -from orders -to payments -relationship IMPORTS` | What conditions govern this proposed dependency?           |
| `daggerwing -check`                                                 | Which constraints hold in the selected project?            |
| `daggerwing -diff -base HEAD -head WORKTREE`                        | What changed architecturally?                              |

A component-level query about importing Payments can return the approved entry point. Without a concrete destination file, it cannot certify
that an import uses that entry point. Without a graph, it cannot decide whether the proposed edge completes a cycle. The response should
list these outstanding checks. An agent can then inspect available declarations with Metalmark, prepare a patch and request a full
comparison.

This distinction keeps simple guidance inexpensive. Mapping a proposed filename against policy need not launch the compiler. An
implementation-dependent verdict requires the relevant snapshot. A passing architecture check leaves compilation, functional tests and
review of business behaviour necessary.

## 10. Cost, reproducibility and limits

The initial evaluator should index files, owners and relationships in memory. Constructing a component graph from a selected set of edges
takes linear time in the size of that input. Finding strongly connected components is also linear in the projected graph. Total cost
includes compiler analysis, JSON transport, selector matching, the number of applicable constraints and evidence formatting.

The subprocess adapter should consume stdout incrementally, keep stderr separate and reject truncated or incompatible reports. Streaming
transport alone does not bound the memory needed to parse a complete graph. Evaluating the baseline before loading the candidate can reduce
peak memory if only findings, coverage and comparison evidence need to survive. Full-snapshot evaluation provides a reference against which
any later incremental algorithm can be tested.

Repeatability requires the same policy, source contents, compiler, analyser, dependency resolution and settings. Metalmark uses locally
installed dependencies when analysing historical revisions. A Git tree ID alone cannot reproduce an earlier installation. Mutable working
trees can also change during analysis. Reports should record the available snapshot metadata and disclose relevant differences.

The adapter should invoke the installed executable with an argument list. External content mappers remain disabled unless explicitly
trusted. Source paths, identifiers and import specifiers can reveal private project details. Reports should remain local unless the operator
chooses to share them.

Static conformance cannot establish runtime dispatch, message delivery, transaction boundaries, cohesive business responsibilities or the
suitability of the architecture itself. Full package export analysis and public type leakage also require richer evidence than entry-point
checks. The first release is scoped to one TypeScript project.

## 11. Implementation roadmap

Phases I–IV constitute the proposed minimum viable product for one TypeScript project. Phase II delivers the first standalone conformance
check. Phase III makes it practical to adopt that check in a repository with existing violations. Phase IV completes the workflow from a
proposed decision to an independently verified patch. Phase V extends that workflow to virtual refactoring experiments after the MVP.

### Acceptance process

Each phase has a proposed audit command following Metalmark's convention. These commands are deliverables of the roadmap. They are not
available in the design draft.

Before implementing a phase, give every numbered criterion a corresponding entry in its acceptance suite. Use hand-labelled TypeScript
fixtures with expected findings written independently of Daggerwing. Exercise the built CLI with the installed Metalmark executable for
integration cases. Controlled malformed reports can test failures that are difficult to reproduce with a real project.

A phase passes when its audit and all preceding audits pass from a clean build. Each audit must list its cases, report failures by criterion
ID and return a non-zero exit status for a missing, skipped or failing required case. An expected rejection counts as a pass only when the
test observes the intended diagnostic and exit status. A crash must never satisfy a rejection test. Keep performance measurements and
comparative studies in Section 11 separate from these functional release criteria.

### Phase I — Specification and architectural mapping

**Objective.** A developer can verify that the policy is well formed and see exactly which implementation elements it governs before
enabling enforcement.

**Deliverables**

- A TypeScript CLI with `-validate` and `-inspect`, a version 1 Zod specification and a locally distributed JSON Schema. Include the
  Commerce example from Section 5 as a runnable fixture.
- A subprocess adapter for the installed Metalmark dependency. Request `-graph -include-unresolved`, validate the JSON report and retain
  source inventory, locations, relationship evidence and diagnostics.
- Scope and path matching, unique component ownership, independent classification dimensions, selector binding and interface entry-point
  checks. Report mapping errors separately from invalid policy and analyser failures.

**Acceptance criteria** — `npm run audit -- phase-i`

| ID  | Required observation                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I.1 | Validate the Section 5 policy without launching Metalmark. Reject duplicate JSON keys, unknown properties, an unsupported version, duplicate constraint IDs and undeclared references. Identify the offending key or reference. |
| I.2 | Inspect a project whose TypeScript configuration is in a subdirectory. Match rebased paths, include hidden files, apply exclusions and assign a file containing only `export {};` even when it has no graph node.               |
| I.3 | Map a declaration to one owner and two independent dimensions. Reject overlapping ownership and conflicting values within one dimension. Report a missing required layer while accepting an omitted optional one.               |
| I.4 | Distinguish an empty planned component, an unassigned file, a missing entry point and an entry point owned by the wrong component. Changing the unassigned policy from warning to error changes the exit result.                |
| I.5 | Consume a valid graph larger than 1 MiB without truncation. Preserve diagnostics on a successful Metalmark exit. Reject invalid JSON, an incompatible report and a failed subprocess without reporting an empty project.        |

### Phase II — Architectural conformance

**Objective.** A reviewer can identify the architectural decision a change violates and inspect the source evidence that establishes the
violation.

**Deliverables**

- `-check` with the selectors, relationship filters, scopes and four operators defined in Section 6.
- Component graph construction, cycle detection and a source-backed example path for each cyclic group.
- Deterministically ordered JSON findings and a human-readable rendering of the same evaluation. Document severity, coverage, constraint
  outcomes and exit behaviour for local and strict CI checks.

**Acceptance criteria** — `npm run audit -- phase-ii`

| ID   | Required observation                                                                                                                                                                                                                                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| II.1 | Evaluate the refund example from Section 1. The original export and an alias of the same function pass. Redirecting the export to the provider violates `orders-provider-calls` while `payments-entry` passes. Importing the application function directly violates the entry-point rule. |
| II.2 | Exercise each selector property and all four scopes. Two overlapping allowlists admit only their intersection. An otherwise permitted dependency still fails an applicable prohibition. Reordering constraints, nodes or evidence preserves the findings.                                 |
| II.3 | Check every supported relationship kind against a matching and a non-matching rule. A read passes a writes-only prohibition. When one edge contains type-only and ordinary imports, a runtime-only prohibition identifies only the ordinary occurrence.                                   |
| II.4 | Detect a two-component cycle formed by unrelated pairs of files with no file-level cycle. Verify each step against source evidence. Removing the closing edge clears the finding. Internal edges and excluded components cannot complete the cycle.                                       |
| II.5 | A computed import makes a relevant entry-point decision indeterminate without affecting an unrelated write rule. Adding a confirmed violation preserves both the violation and partial coverage. Distinguish these outcomes from an empty source selection.                               |
| II.6 | For the same fixture, human and JSON reports agree on rule IDs, locations and outcomes. A warning alone succeeds. Strict CI fails for a confirmed error, relevant indeterminacy or invalid input and identifies which condition occurred.                                                 |

### Phase III — Architectural change analysis

**Objective.** A team can reject new architectural violations while continuing to work on a codebase with known debt. A reviewer can
distinguish a repaired dependency from a dependency the analyser can no longer resolve.

**Deliverables**

- `-diff` for two Git revisions, the index, the working tree and a proposed patch. Obtain complete Metalmark graphs for each endpoint and
  record the selected project, policy and available snapshot identifiers.
- Comparison of introduced, persistent, resolved and uncertain findings under one approved policy, with occurrence counts and changes to
  cycle edges. Report policy edits separately.
- A documented CI workflow that blocks new errors and uncertain comparisons under strict enforcement while retaining existing findings for
  review.

**Acceptance criteria** — `npm run audit -- phase-iii`

| ID    | Required observation                                                                                                                                                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| III.1 | In a temporary Git repository, distinguish a committed edit, a staged edit and a further unstaged edit. Include a non-ignored untracked source in the working tree only. A patch and its equivalent commit produce the same architectural changes. Reject a mismatched patch base tree. |
| III.2 | Change a permitted type-only import to an ordinary import and separately to a side-effect import. Detect both regressions even when Metalmark's declaration diff is empty. An unrelated function-body change introduces neither.                                                        |
| III.3 | Redirect the refund export and attribute the new violation to the unchanged caller. Inserting a blank line preserves finding identity. A second prohibited occurrence increases the count. Replacing one violation with another fails CI even when the total stays constant.            |
| III.4 | Removing a prohibited dependency with adequate evidence resolves it. Losing target resolution instead produces an uncertain comparison. Incomplete baseline evidence also prevents claiming that a newly visible violation was certainly introduced.                                    |
| III.5 | Detect a new component cycle and an additional offending edge inside an existing cyclic group. Reordering the witness path alone produces no architectural change.                                                                                                                      |
| III.6 | A patch that deletes the governing rule and introduces a violation still fails against the approved policy. Report the policy edit separately. If the selected policy cannot be loaded, stop with an explicit error.                                                                    |

### Phase IV — Pre-implementation guidance and MVP release

**Objective.** A human or coding agent can ask what a proposed change must satisfy, then verify the completed change using the same policy
and evaluator.

**Deliverables**

- `-explain` for existing and proposed paths, with predicted ownership, classifications, applicable constraints, rationales and approved
  entry points.
- `-query` for proposed relationships. Distinguish permitted, prohibited, unconstrained and indeterminate decisions. Identify checks that
  require a concrete target or a current graph.
- A distributable npm CLI with all six commands from Section 9, local schema, example policies, machine-readable report documentation and a
  worked agent and CI workflow. Document supported Metalmark and Node.js versions.

**Acceptance criteria** — `npm run audit -- phase-iv`

| ID   | Required observation                                                                                                                                                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IV.1 | Explain a proposed `src/orders/CancelOrder.ts` before it exists. Predict its owner and relevant rules without starting Metalmark. After creating the file, `-inspect` agrees with the prediction. Flag an ambiguous proposed path.                                                          |
| IV.2 | A component-only Orders-to-Payments import query identifies the approved entry point and outstanding checks. A concrete deep import is prohibited. An unrelated relationship with no governing rule is unconstrained.                                                                       |
| IV.3 | A proposed import that would close a cycle remains undecided on that check without a graph. Given the graph, identify the cycle and verify that evaluating the equivalent patch produces the same rule ID and component path up to rotation.                                                |
| IV.4 | Run the refund task end to end. Capture the relevant guidance, reject a patch that redirects the call and accept a corrected patch. All three reports identify the same policy. No LLM or network service participates in the verdict.                                                      |
| IV.5 | Install the packed release into a clean fixture with its declared dependencies. With network access disabled after installation, run all six commands from outside the development checkout. Verify JSON output, exit statuses and that the analysed source and Git index remain unchanged. |

### Phase V — Virtual refactoring experiments

**Objective.** Assess architectural consequences before applying a supported Metalmark transformation to disk.

**Deliverables**

- An experiment workflow that consumes Metalmark's original graph and the complete virtual graph returned by
  `-experiment -include-graph -include-unresolved`. Reuse Phase III comparison and Phase II conformance semantics.
- A report separating compiler diagnostics, architectural changes and uncertain results. State which transformation was evaluated and
  whether the analyser could perform it.

**Acceptance criteria** — `npm run audit -- phase-v`

| ID  | Required observation                                                                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V.1 | Move a function virtually across a boundary so an unchanged caller acquires a prohibited target. Compare the result with an independently prepared equivalent Git patch. Both identify the same architectural regression.                                  |
| V.2 | A permitted rename within a component introduces no architectural violation. An experiment with compiler errors reports those separately from any architectural findings. A rejected transformation yields no conformance verdict for the proposed state.  |
| V.3 | Detect an evidence-only change in paired graph fixtures even when the compact graph delta is empty. Reject a missing or malformed virtual graph. Confirm that successful and failed experiments preserve source contents, untracked files and index state. |

## 13. Conclusion

The refund example gives Daggerwing a concrete test of usefulness. A reviewer should be able to see that an unchanged caller acquired a
direct dependency on a provider, that the import still used the approved entry point and that a specific architectural decision explains why
the change matters.

Metalmark already supplies the kinds of implementation evidence needed to investigate that question. Daggerwing's responsibility is to make
the decision explicit, evaluate it consistently across snapshots and explain the limits of the result. Its value will depend on whether
developers can maintain those decisions at a lower cost than repeatedly rediscovering them during review.
