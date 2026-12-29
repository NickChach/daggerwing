# Daggerwing

## Architectural conformance and change analysis for TypeScript

**Technical whitepaper · v0.1.0 · Design draft · December 2026**

## Abstract

Daggerwing is a proposed open-source tool for architectural conformance and change analysis for TypeScript. Developers describe
architectural ownership, interfaces and constraints in a version-controlled `daggerwing.json` file. Daggerwing uses Metalmark's
compiler-resolved evidence to evaluate a TypeScript project, explain individual decisions and compare the architectural consequences of
alternative implementations. A human or AI coding agent can consult the same policy before editing and after producing a patch.

The central claim to test is that comparing **the meaning of dependencies across revisions** can reveal consequential changes that a review
of modified files or import paths alone would miss. The design also sets a limit on the conclusions a tool may draw when it cannot resolve a
dependency.

This paper describes a proposed first release. Metalmark capabilities discussed here were examined in version 0.6.1. Sections 5 and 6
specify the proposed language. Commands and reports illustrate the design.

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

Metalmark is a mandatory direct production dependency. Each Daggerwing release uses the latest Metalmark release available at release time.
Metalmark's CLI output is authoritative. When that output changes, Daggerwing updates its consumer and release tests alongside it. The
version cited in this paper identifies the evidence examined during design.

Daggerwing invokes its own npm-installed Metalmark executable as a subprocess and reads its JSON output. It does not import Metalmark
internals, require a library API or create a second TypeScript compiler project. Policy-only questions can be answered without starting a
compiler process.

The proposed implementation uses TypeScript, Node.js, ECMAScript modules and npm. The document reader checks raw JSON integrity before
parsing can discard duplicate keys. Zod defines the structural grammar of the policy and supplies inferred TypeScript types where
appropriate. Generate the local editor schema from those definitions, targeting JSON Schema Draft 2020-12. Verify the generated dialect and
run the same structural fixtures through both validators. For constructs the editor schema cannot express, document the difference and
retain the runtime check. The editor cannot certify document encoding, duplicate keys, cross-references, endpoint compatibility or project
bindings.

Daggerwing validates the parts of Metalmark's output it consumes and preserves analysis diagnostics. Subprocess and malformed-output
failures are operational errors. Daggerwing's language version and its CLI report version are independent of the dependency release.

The core operates on in-memory values. After installation, routine evaluation should require no network access, database, background service
or LLM. Live project analysis inherits the supported platform and runtime requirements of the installed Metalmark release.

## 4. The architectural model

An **element** is a file, declaration, package or synthetic node such as an IPC channel or bridge in the analysis. A **relationship**
connects a source element to a target and records how the analyser established that connection. A single relationship can have multiple
source occurrences.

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
slash-separated relative paths. A single `*` stays within a segment, `?` matches one Unicode code point within a segment and a complete `**`
segment matches zero or more segments. Hidden names participate. Patterns match complete paths. Exclusion wins over inclusion regardless of
ordering.

Scope selects governed files from that inventory. Two matching owners constitute an error. An unassigned file produces a warning by default
and fails binding when `unassigned` is `error`. Ignoring the warning does not turn an unknown owner into a known one. Files outside scope
remain observable as dependency targets. Files absent from the compiler project require a separate inventory if repository-wide coverage is
claimed.

## 5. Architectural specification language, version 1

Sections 5 and 6 define the proposed version 1 language. **Must** marks a conformance requirement and **may** marks an option. Examples
illustrate the rules. Where a field is optional, omission has the meaning given here. Section 5 defines the document and its binding to a
project. Section 6 defines the predicates, operators and decisions. Sections 7 and 8 explain reporting and comparison.

### 5.1 Document grammar

A `daggerwing.json` file contains one UTF-8 JSON object. Reject malformed UTF-8, comments, trailing commas, duplicate keys at any depth
(including equivalent decoded spellings such as `"id"` and `"\u0069d"`), and unpaired Unicode surrogates. Object shapes are closed. Any
property not listed for that shape is an error. Field names, enum values, identifiers and string comparisons are case-sensitive. No field
accepts `null`. Do not coerce types, interpolate variables, execute expressions or fetch remote documents.

The following notation applies throughout the reference.

| Form              | Accepted JSON value                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Text`            | A string containing at least one character other than JSON whitespace. Preserve the decoded value without trimming or case folding. |
| `Id`              | A string matching the entire expression `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`. Examples include `orders` and `orders-provider-calls`.   |
| `List<T>`         | An array of one or more values of type T. Repeated alternatives have the same effect as one occurrence.                             |
| `Choice<T>`       | One T or a `List<T>`. Nested arrays are invalid.                                                                                    |
| `Map<T>`          | A JSON object keyed by Id, with values of type T. Each map defines a separate namespace.                                            |
| `Path`, `Pattern` | A literal file path or a path pattern as defined in Section 5.2.                                                                    |

Component, interface, dimension and constraint IDs are unique within their respective namespaces. Value IDs are local to a dimension.
References resolve against the entire document, so a declaration can follow its use. Object order and the order of alternatives and
constraints do not affect decisions. Duplicate constraint IDs are errors even when their bodies are identical.

| Root property         | Type                | Presence and meaning                                                                                              |
| --------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `version`             | Integer             | Required. Exactly `1`. This versions the language independently of the packages and Git history.                  |
| `$schema`             | Text                | Optional editor hint. Ignored during evaluation, including when it names a remote URL.                            |
| `name`, `description` | Text each           | Optional documentation. Neither participates in matching.                                                         |
| `project`             | Path                | Optional. Defaults to `./tsconfig.json`. Selects one Metalmark compiler project.                                  |
| `scope`               | Scope               | Optional. Defaults to all reported source files within the architectural root. Unassigned files produce warnings. |
| `components`          | `Map<Component>`    | Required, with at least one entry.                                                                                |
| `classifications`     | `Map<Dimension>`    | Optional. Defaults to `{}`.                                                                                       |
| `interfaces`          | `Map<Interface>`    | Optional. Defaults to `{}`.                                                                                       |
| `constraints`         | Array of Constraint | Required. `[]` permits mapping alone and imposes no relationship restrictions.                                    |

This is a minimal policy for a project that treats every source file below `src` as part of one component.

```json
{
	"version": 1,
	"components": { "app": { "include": ["src/**"] } },
	"constraints": []
}
```

An empty policy can still produce mapping errors. It cannot grant an explicit permission for a proposed dependency.

### 5.2 Paths and patterns

The **architectural root** is the top-level directory of the TypeScript project. Place `daggerwing.json` there and run Daggerwing from that
same directory. The working directory is the root. For local analysis read only `./daggerwing.json`. Do not search ancestors or descendants,
infer the root from Git or accept a `-config` override. A missing file is an explicit error. For Git comparisons Section 8.3 selects the
policy at this same root-relative location in the base snapshot.

The `project` field selects a TypeScript configuration at or below this root. For example, `config/tsconfig.json` selects a nested
configuration without moving the root. Resolve the default `./tsconfig.json` the same way. All authored file patterns and entry points
remain root-relative. Put the specification at a common project root if the architecture must govern several source directories.

**Implementation identity** is the opaque ID supplied by Metalmark. **Architectural path** is the matching key for a file and its
declarations. Preserve both. Resolve reported relative paths against the directory of the reported TypeScript configuration, normalise
platform separators to `/`, collapse lexical dot segments and rebase against the architectural root for that snapshot. Preserve case. Test
containment by whole segments. Never look up a historical path in today's filesystem, follow symlinks independently or reconstruct IDs from
matching keys.

For example, `../src/Order.ts` reported relative to `config/tsconfig.json` maps to `src/Order.ts`. An outside-root result such as
`../shared/Money.ts` remains a possible target and is excluded from governance **before** pattern matching, even with `**`. The restrictions
below apply to authored paths. Several declarations sharing a file are normal. Count repeated spellings of the same file identity once. If
distinct file identities collapse onto one architectural path, retain both IDs, report `PATH_COLLISION` and withhold a unique binding for
that path. Never silently merge the identities.

A Path is a non-empty relative path with an optional leading `./`, removed before comparison. Reject absolute paths, drive prefixes,
backslashes, NUL, empty segments, trailing slashes, remaining `.` or `..` segments and wildcards. The same rules apply to Pattern except for
the wildcard grammar below. A reported file outside the architectural root remains observable as a target but cannot be selected for
governance by escaping the base with `..`.

| Pattern token              | Semantics                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `/`                        | Separates path segments. Match the entire relative path, including the filename.                                 |
| `*`                        | Zero or more Unicode code points within a segment.                                                               |
| `?`                        | Exactly one Unicode code point within a segment.                                                                 |
| `**`                       | Zero or more complete segments. Must occupy a whole segment. Reject embedded double stars such as `a**b`.        |
| Other permitted characters | Literal, including dots, brackets, braces and `!`. There is no negation, expansion or regular-expression syntax. |

A wildcard matches a leading dot. `src/**/Order.ts` matches both `src/Order.ts` and `src/.legacy/Order.ts`. `src/*/Order.ts` matches the
latter only. `src/orders/**` cannot match `src/orders2/a.ts`. An include list matches if any pattern matches. Any matching exclusion removes
the file. A later include cannot reinstate it.

### 5.3 Scope and component binding

| Object    | Property      | Type and default                                                                                   |
| --------- | ------------- | -------------------------------------------------------------------------------------------------- |
| Scope     | `include`     | Optional `List<Pattern>`. Omission selects all reported source files under the architectural root. |
| Scope     | `exclude`     | Optional array of Pattern. Defaults to `[]`.                                                       |
| Scope     | `unassigned`  | Optional `error`, `warning` or `ignore`. Defaults to `warning`.                                    |
| Component | `include`     | Required `List<Pattern>`.                                                                          |
| Component | `exclude`     | Optional array of Pattern. Defaults to `[]`.                                                       |
| Component | `description` | Optional Text.                                                                                     |

Start with `sourceFiles`, including files without graph nodes. Apply scope once. For each remaining file, compute the set of matching
components using each component's own include and exclude lists. Exactly one match binds the file. More than one is a binding error, even if
a pattern appears more specific. Zero leaves ownership unknown. `unassigned` controls the mapping diagnostic only. `ignore` suppresses that
diagnostic without inventing an owner or removing the source from file-based rules.

An empty component is permitted and reported as empty. A project with zero governed files must report that fact explicitly. A declaration
inherits its file's ownership. Out-of-scope files have no governed owner, even if a component pattern would match. They can still match
destination file selectors. Packages have a resolved package identity and no file owner.

Record scope and ownership separately. Every reported source has exactly one scope state. Check `outside-root` first, then `excluded` for an
explicit exclusion, then `not-included` for an inclusion miss, otherwise `governed`. Only governed files have an ownership state. External
packages and unresolved destinations are separate target categories.

| Ownership    | Candidate owners | Binding consequence                                                               |
| ------------ | ---------------- | --------------------------------------------------------------------------------- |
| `assigned`   | One              | Use that owner for the file and its declarations.                                 |
| `unassigned` | None             | Apply `scope.unassigned`. Retain the file in coverage counts even under `ignore`. |
| `ambiguous`  | More than one    | Retain every candidate, emit an error and select none.                            |

A path collision prevents binding for the affected path and is reported separately from multiple matching components. A file-only check may
still use independent evidence. For an ambiguous owner, evaluate an ownership predicate across the candidate owners. If all agree, retain
their answer. If they disagree, the answer is unknown. Use a single consistent assignment for repeated references to the same file. The
binding error persists in either case.

### 5.4 Classification dimensions

Each key of `classifications` names a Dimension. Each key of its `values` map names one possible value. For example, `layer` and `runtime`
may both describe a payment function, while `application` and `infrastructure` compete within the same layer dimension.

| Object    | Property      | Type and default                                                                         |
| --------- | ------------- | ---------------------------------------------------------------------------------------- |
| Dimension | `values`      | Required non-empty `Map<Value>`.                                                         |
| Dimension | `requiredFor` | Optional Coverage object. Omission allows files to have no value for this dimension.     |
| Value     | `include`     | Required `List<Pattern>`.                                                                |
| Value     | `exclude`     | Optional array of Pattern. Defaults to `[]`.                                             |
| Coverage  | `component`   | Optional `Choice<Id>` of declared component owners. Omission selects all governed files. |
| Coverage  | `exclude`     | Optional array of Pattern. Defaults to `[]`.                                             |

Evaluate each dimension independently for every governed file. Match each value's patterns in the same manner as a component. Two different
matching values are a binding error. One match assigns the value to the file and its declarations. Zero matches leaves the dimension absent
unless coverage requires it, in which case binding fails.

`requiredFor` controls only the obligation to have a value. It never limits where a matching value is assigned. An explicit
`requiredFor: {}` requires a value on every governed file. When `component` is supplied, use the union of those owners, then remove excluded
paths. If ownership is unknown and a missing value could violate the obligation, report indeterminate coverage. Coverage cannot refer to
another dimension or depend on the result of a constraint.

Record each dimension as `assigned` (one value), `absent` (optional and unmatched), `missing` (required and unmatched) or `ambiguous`
(multiple values). Retain every candidate for an ambiguity. Apply the same agreement rule as for ownership. A missing required
classification is an error and its value is unknown. An absent optional value is a definite non-match. If requiredness itself cannot be
decided and there is no value, use `undetermined` and record the coverage gap. No classification is inferred from another dimension. Report
counts for every state even when no individual diagnostic is due.

### 5.5 Interfaces

Each Interface has a required `component` (one declared component Id), required `entryPoints` (`List<Path>`) and optional `description`
(Text). Each entry point is an exact resolved file path. Directory shorthand and patterns are invalid. Several interfaces may belong to one
owner and may share paths. The name of an interface is independent of TypeScript's `interface` declaration kind.

Bind each listed path separately. An inventoried entry point must be governed and uniquely owned by the declared component. Exclusion,
absent ownership, ambiguity or a different owner is an error. When the path is absent from the source inventory, distinguish an empty
planned component (information) from one with assigned implementation files (error). This describes availability to the selected project. No
filesystem probe is required. A known inventory gap or disputed ownership that prevents this distinction yields uncertain readiness instead.
Never authorise an unresolved path. Only a referencing constraint enforces the interface on consumers. Section 9 defines the corresponding
inspection diagnostics.

### 5.6 Complete Commerce policy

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

### 5.7 Runnable fixture inventory

Use the three original source listings in Section 1 verbatim, including their first-line path comments. Complete the fixture with the two
files below, each exporting one function. These inert stand-ins isolate resolution from network and database work.

```typescript
// src/payments/infrastructure/provider.ts
export async function refundWithProvider(_id: string): Promise<void> {}
```

```typescript
// src/payments/application/audit.ts
export async function recordRefund(_id: string): Promise<void> {}
```

Place the Section 5.6 policy and the following `tsconfig.json` at the project root.

```json
{
	"compilerOptions": {
		"target": "ES2022",
		"module": "ESNext",
		"moduleResolution": "Bundler",
		"strict": true,
		"types": [],
		"noEmit": true
	},
	"include": ["src/**/*.ts"]
}
```

Expect five governed and assigned source files. Orders owns `CancelOrder.ts`. Payments owns the other four. The application layer contains
`refund.ts` and `audit.ts`, infrastructure contains `provider.ts`, and both `index.ts` and `CancelOrder.ts` lack an optional layer. The sole
entry point is bound. Redirecting the export as in Section 1 preserves these mappings. A listed package such as `node:crypto` need not be
imported for the policy to be valid.

## 6. Selectors, constraints and evaluation

### 6.1 Element selectors

A Selector is either exactly `{"all": true}` or a non-empty object containing the fields below. The universal selector matches every
candidate in its current position. It cannot broaden a constraint's scope. `all: false` and an empty selector are invalid.

| Property         | Type                        | Match                                                                                                              |
| ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `component`      | `Choice<Id>`                | The file's owner is one of the declared components.                                                                |
| `classification` | Non-empty `Map<Choice<Id>>` | For every named dimension the file has one of the listed values. Resolve each value in its own dimension.          |
| `file`           | `Choice<Pattern>`           | The file itself or the containing file of the element matches a listed pattern.                                    |
| `kind`           | `Choice<ElementKind>`       | The exact implementation element kind matches.                                                                     |
| `name`           | `Choice<Text>`              | The exact name reported for a declaration matches, including any member qualification. No glob or alias expansion. |
| `package`        | `Choice<Text>`              | The resolved package node's name matches exactly. Valid only as a destination selector.                            |

`ElementKind` is one of `file`, `package`, `function`, `class`, `interface`, `type-alias`, `enum`, `enum-member`, `variable`, `method`,
`property`, `ipc-handler`, `ipc-channel` or `ipc-bridge`. The nine kinds from `function` through `property` are declarations. A file-backed
IPC handler inherits the file's mapping. Synthetic channels and bridges have no owning file. Version 1 evaluates outgoing occurrences from
governed file-backed sources only. A synthetic target can match `kind` or `all` under scope `all`. No ownership or extra call path is
inferred through a channel.

Combine fields with AND, alternatives within a field with OR and classification dimensions with AND. An absent optional classification is a
definite non-match. Unknown ownership on a governed file is an unknown comparison. A field inapplicable to a known kind is false. For
example, a package never matches a file pattern. Resolve package subpaths using the provider's reported package name, so `next/font/google`
can match `next`. There is no prefix matching on the authored specifier.

```json
{
	"component": ["orders", "payments"],
	"classification": { "layer": "application" },
	"kind": ["class", "function"]
}
```

Under Section 5.6, the application function in Payments matches. The provider function fails the layer test. The Orders caller has no layer
value and therefore fails it too. The selector does not cause a file-level import to be attributed to each function in that file.

### 6.2 Relationship selectors

A `relationships` field is a `List<Relationship>`. A Relationship is a kind string or an object containing a required `kind` with the same
string and, only for `IMPORTS`, an optional `importKind` of type `Choice<ImportKind>`. A bare string is equivalent to an object with only
`kind`. An occurrence qualifies if any entry matches both its kind and any attribute filter. Overlapping alternatives select that occurrence
once.

| Kind              | Evidence selected                                                                        | Included by default |
| ----------------- | ---------------------------------------------------------------------------------------- | ------------------- |
| `IMPORTS`         | A file imports or re-exports a module.                                                   | Yes                 |
| `CALLS`           | A resolved invocation or construction.                                                   | Yes                 |
| `TYPE_DEPENDS_ON` | A recorded explicit or inferred type dependency.                                         | Yes                 |
| `EXTENDS`         | A declared inheritance relationship.                                                     | Yes                 |
| `IMPLEMENTS`      | An explicit implementation relationship. Structural compatibility alone is insufficient. | Yes                 |
| `READS`           | A recognised read.                                                                       | Yes                 |
| `WRITES`          | A recognised mutation.                                                                   | Yes                 |
| `REFERENCES`      | A recorded reference to a declaration.                                                   | Yes                 |
| `RENDERS`         | A recognised component rendering relationship.                                           | Yes                 |
| `IPC`             | A supported inter-process relationship in the direction recorded by Metalmark.           | No                  |
| `TESTS`           | A recognised test invocation.                                                            | No                  |

Omission uses the nine marked kinds for `forbid`, `allow-only` and `acyclic`. The set is fixed for version 1. Explicit lists replace it.
`access-through` has its own fixed selection. Each rule examines direct occurrences. Only `acyclic` reasons about paths, and those paths
exist in the component projection. No operator implies transitive declaration reachability.

`ImportKind` is one of `type-only`, `runtime`, `side-effect`, `dynamic` or `require`. Use the classification supplied for the source
occurrence, including mixed imports classified as `runtime`. This describes syntax, without predicting emitted code. Read each record in an
edge's evidence array separately before grouping findings. For example, the following filter excludes only the type-only form.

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

```typescript
import type { PaymentResult } from "../payments/index";
import { refund } from "../payments/index";
```

Even if the graph contains a single import edge, only the second line qualifies. A change in that evidence can change a verdict while both
endpoint IDs and the edge kind stay fixed.

### 6.3 Constraint grammar

Each Constraint is a closed object formed by the common properties and exactly one operator row below. A field absent from that row and the
common properties is forbidden. Operator names are literal strings.

| Common property | Type                          | Meaning                                                          |
| --------------- | ----------------------------- | ---------------------------------------------------------------- |
| `id`            | Required Id                   | Stable identifier unique across the constraint array.            |
| `type`          | Required operator name        | Selects the operator-specific fields and semantics.              |
| `description`   | Optional Text                 | Human-readable instruction.                                      |
| `rationale`     | Optional Text                 | Reason for the decision. Neither text field affects the verdict. |
| `severity`      | Optional `error` or `warning` | Defaults to `error`. Controls enforcement only.                  |

| Operator         | Additional required fields                                 | Additional optional fields                                                  |
| ---------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `forbid`         | `from` and `to`, both Selector                             | `scope` (default `all`), `relationships`                                    |
| `allow-only`     | `from` and `to`, both Selector, and `scope`                | `relationships`                                                             |
| `access-through` | `from` (Selector), `interface` (one declared interface Id) | None                                                                        |
| `acyclic`        | None                                                       | `components` (`List<Id>`, default all declared components), `relationships` |

The root `scope` object selects files. A constraint's `scope` is a string selecting relationships. The two apply in sequence. For a source
`s` and resolved target `t`, use the following tests.

| Constraint scope  | Candidate relationship                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `all`             | Any qualifying occurrence from a governed source, including internal, out-of-scope and external destinations. |
| `internal`        | Both endpoints are governed and have the same owner.                                                          |
| `cross-component` | Both endpoints are governed and have different owners.                                                        |
| `external`        | The target is a resolved package, including a recognised Node built-in package node.                          |

If an endpoint is known to be outside governance, both owner-based scopes are false. If both are governed but a required owner is unknown,
those scopes are undecided. A known out-of-scope file is never an external package. To restrict destinations beyond known components, use
`all` with an explicit target selector. Unknown resolution is handled in Section 6.6.

### 6.4 Operator semantics

For each resolved evidence occurrence `e` with endpoints `s` and `t`, let `Q(e)` mean that its source is governed, `from(s)` matches, its
relationship filter matches and its constraint scope admits the pair. Let `T(t)` mean that `to` matches the target. Evaluate the following
violation predicates independently. A true predicate establishes a counterexample.

#### 6.4.1 Forbid

The violation predicate is `Q(e) AND T(t)`. Restricting one relationship kind leaves the others untouched.

```json
{
	"id": "domain-no-infrastructure",
	"type": "forbid",
	"from": { "classification": { "layer": "domain" } },
	"to": { "classification": { "layer": "infrastructure" } },
	"relationships": ["TYPE_DEPENDS_ON", "CALLS"]
}
```

This fragment assumes a declared `domain` layer. A domain return type that Metalmark resolves to an infrastructure declaration violates the
rule even if it is inferred. An import alone cannot establish either selected relationship. Conversely, an import-only rule cannot establish
the absence of an inferred type dependency.

#### 6.4.2 Allow-only

The violation predicate is `Q(e) AND NOT T(t)`. The rule imposes no obligation to use any listed target. Every candidate outside the
permitted set is a violation. If the destination selector currently matches nothing, the allowed set is empty. Do not skip the rule.

```json
{
	"id": "orders-components",
	"type": "allow-only",
	"scope": "cross-component",
	"from": { "component": "orders" },
	"to": { "component": "payments" },
	"relationships": ["IMPORTS"]
}
```

An import from Orders into Payments passes. An import into a third governed component fails. Imports within Orders and imports of
`node:crypto` are outside this rule. The external allowlist in Section 5.6 separately checks the latter. To prohibit all cross-component
imports, use `forbid` with this scope and `"to": {"all": true}`.

#### 6.4.3 Access-through

Let `C` be the owner declared by the referenced interface and `P` its set of exact entry-point paths. Select every `IMPORTS` occurrence,
including type-only imports and re-exports, from governed files matching `from`. A violation occurs when the source owner differs from `C`,
the destination owner is `C` and the resolved destination path is outside `P`. Internal imports and targets belonging to other components
are outside the rule. A path alias resolving to a listed file passes. There is no implicit permission to depend on `C`.

```typescript
// Two alternative imports in src/orders/CancelOrder.ts
import { refund as viaEntry } from "../payments/index";
import { refund as viaImplementation } from "../payments/application/refund";
```

Under `payments-entry` the first import passes and the second fails, even when both names resolve to the same function. A `CALLS` edge to
that function cannot itself violate this operator. If two applicable interfaces restrict entry into the same component, a qualifying import
must satisfy both. List alternative paths together on one interface to authorise their union.

#### 6.4.4 Acyclic

Build an induced directed graph on the selected components. For each matching relationship with two known, distinct owners in that set, add
an edge from the source owner to the target owner. Coalesce parallel component edges while keeping all their evidence. Exclude internal
edges and edges incident to omitted components. A path may mix selected kinds.

Each strongly connected group of two or more components constitutes one violation. Report its sorted members, its internal directed edges
and a closed witness path with at least one source occurrence per step. For a deterministic witness, start at the smallest member ID and
choose the shortest cycle through it, breaking ties by the sequence of IDs in ascending lexicographic order. For parallel evidence choose
the first by normalised file, line, column, kind and endpoint IDs, in that order. Compare strings by Unicode code point and coordinates
numerically.

For example, `Orders.create → Payments.charge` and `Payments.refund → Orders.find` form a two-component cycle. No invocation path between
`charge` and `refund` is required. Removing the second edge breaks the cycle. A third, excluded component cannot serve as a hidden
intermediate step.

### 6.5 Composition and policy queries

All applicable constraints hold simultaneously. Reordering them, changing prose or adding a broader allowlist cannot neutralise a
prohibition. Two applicable allowlists admit only their intersection. There is no implicit permission to access an internal file, no rule
priority and no exception syntax. Unaddressed relationships are unconstrained. A warning-level prohibition is still a prohibition when
answering a query.

For a proposed direct relationship, first bind any supplied file paths using the same scope and mapping rules. An applicable `forbid`
restricts only matching destinations. An `allow-only` governs every destination inside its candidate scope. An `access-through` governs
incoming imports into its owner. An `acyclic` check on a proposed edge asks whether adding that edge creates a cycle through it, including
whether the target already reaches the source in the selected graph. Report existing cycles separately. A same-owner edge cannot create a
projected cycle.

| Query decision  | Condition, in descending precedence                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `prohibited`    | At least one applicable rule rejects the proposal.                                                                       |
| `indeterminate` | No rejection is established and a missing endpoint fact or graph could change the decision. List the outstanding checks. |
| `permitted`     | At least one restriction governs the proposal, all governing checks can be evaluated and none rejects it.                |
| `unconstrained` | No restriction governs the proposal.                                                                                     |

A query for an import into Payments without a destination file can return the approved paths, but cannot certify entry-point compliance. A
component-only question also cannot establish the layer of a particular callee. Preserve any outstanding checks even when another rule
establishes a prohibition.

### 6.6 Incomplete evidence and result precedence

Evaluate missing facts using three truth values. A known false operand makes an AND false. A known true operand makes an OR true. Otherwise
a combination containing unknown is unknown. Negating unknown leaves it unknown. Test known endpoint facts before inferring uncertainty. In
particular, a computed import from Orders cannot affect a write-only rule for Payments.

Preserve the facts available at each unresolved site. Ask whether any destination consistent with those facts could change the result.
Unresolved evidence alone cannot establish a prohibited destination.

- For an import, use the importing file as the source even when the unresolved record identifies an enclosing declaration. Retain that
  declaration as context. Respect known import forms. A computed specifier or missing module leaves the target open unless other evidence
  narrows it. A known external package with unknown identity can affect an external allowlist but cannot establish a cross-component import.
- A relative fallback is an authored reference. Match the fallback edge and unresolved record by normalised file, source position, import
  form and specifier. Count that site once and never treat the guessed path as a verified destination.
- Preserve compiler and mapper diagnostics. A missing file or analysis region affects predicates whose evidence it could hide. If the
  affected extent cannot be bounded, mark potentially affected checks partial. Unrelated type errors do not imply missing dependencies. An
  empty unresolved list cannot certify runtime completeness.

#### 6.6.1 Calls and declared contracts

Architectural conformance checks the dependencies expressed by the source. Runtime dispatch can remain open even when the static
dependency is clear. Evaluate every resolved `CALLS` occurrence, including calls through aliases and re-exports. Evaluate imports,
type references and other recorded relationships independently. An unresolved call cannot erase any of these relationships.

For example, suppose Payments imports an Orders workflow and supplies its own refund function to the workflow's `run(refund: () => void)`
parameter. Calling `refund()` inside Orders expresses reliance on that contract. It does not by itself establish an Orders dependency on
Payments or a cycle back to Payments. If Orders instead imports and calls the Payments implementation directly, both occurrences count.
If Orders uses a callback type declared in Payments, any reported `TYPE_DEPENDS_ON` relationship still counts.

Use Metalmark's `reason` to distinguish a visited call from a skipped scope and `destination` to interpret the available target evidence.
Apply the following rules to both direct checks and the component graph.

1. A verified `standard-library`, `node-builtin` or `external-dependency` destination cannot supply a missing local call edge.
   Preserve evidence such as `global` and `wellKnownSymbol`. A symbol key alone cannot identify its receiver's implementation.
   A global binding creates no package import.
2. A `project-local` destination can hide a static dependency. Use the reported declaration file, when available, to restrict possible
   owners and file matches. A declaration can exist without an indexed callable. Retain uncertainty wherever the missing edge could
   change the result.
3. For a visited `dynamic` call (`no-local-target`), consider the declared `evidence.signature` and every entry in
   `evidence.signatureCandidates` together. When at least one signature is present and all origins are library, Node built-in or external
   dependency declarations, the call adds no local coverage gap. This applies to an array parameter's `push` method even though the
   caller could supply an override.
4. The same applies to a visited `dynamic` invocation through a supplied function parameter or a typed member of an injected object
   when all reported signatures are project-local contract declarations (`FunctionType`, `CallSignature` or `MethodSignature`).
   Require at least one such signature. A parameter alone is insufficient. A concrete function, method or arrow implementation is
   distinct from a contract declaration.
5. Otherwise retain plausible local targets for relevant `dynamic` and `unknown` calls. This includes missing signatures, mixed local
   and external candidates, and competing implementations whose completeness is unknown. A selected overload cannot overrule other
   candidates. A signature alone cannot clear an `unsupported-scope` gap. Use available source, relationship and destination facts to
   exclude checks the site cannot affect.

Preserve the analyser's runtime evidence. A signature describes the contract TypeScript checked and cannot identify the runtime
implementation or establish a call edge. Include a site in a constraint's `unresolved` list only if it leaves an architectural question
open. Retain its location, reason, destination and supporting evidence there. Complete coverage makes no guarantee about runtime dispatch.

#### 6.6.2 Possible call implementations

For a call that still leaves a local dependency open, consult Metalmark's `callImplementations` in the same graph.
Match the original source identity, one-based start and exclusive end coordinates, and enclosing caller ID. A top-level
site without an enclosing declaration can match its file caller. Chained calls can share a start position. Never join by
start position alone. Keep each candidate's opaque ID and rebase its declaration location for reporting.

An exhaustive `resolved` group has one implementation and an exhaustive `alternatives` group has at least two distinct
implementations. Validate the candidate IDs and locations against the graph before relying on completeness. Reject
contradictory claims of exhaustiveness as unusable analyser output. A `partial` or `unknown` group, or the absence of a
group, leaves the existing uncertainty rules in force. A list of signatures never proves an exhaustive set of implementations.

For an exhaustive group, evaluate the direct rule against each candidate using the same selectors and scope as for a
resolved target. If every candidate rules out a violation, the site leaves coverage complete. Otherwise retain the site
once as a gap. For cycles, only the candidate owners can contribute possible destinations. Apply the usual component
selection and ownership rules, and retain the site only when it could contribute to a cycle or a relevant binding gap.
For example, two possible callbacks inside Orders cannot create a cross-component call. Either could still matter to a
prohibition on a specific Orders function.

Implementation groups supply no confirmed edges, even when exhaustive. They cannot establish a finding, remove a
confirmed binding dependency or turn an injected contract into a dependency on its provider. For a relevant unresolved
site with a matching group, retain its basis, resolution, exhaustiveness, candidates and any limitations in `implementation`.

#### 6.6.3 Cycles and result precedence

For cycles, use the resolved projection for confirmed findings. Do not add edges for alternative owners of an ambiguously bound file. That
binding error stands separately. For instance, if both Orders and Payments refer to a file owned by either one, combining both assignments
invents a cycle absent under either single assignment. If the binding error can affect the cycle check, mark coverage partial. For genuinely
unresolved references from known owners, a second projection may include all plausible component destinations. A possible cycle involving an
uncertain edge indicates a coverage gap only. This conservative approximation can overestimate which cycles are possible together.

For each constraint apply these tests in order.

1. Return `violated` if any counterexample is confirmed. Independently retain partial coverage and unresolved sites.
2. Return `indeterminate` if no counterexample is confirmed and relevant evidence is missing.
3. Return `not-applicable` when no eligible source element matches, or fewer than two selected components have governed files for a cycle
   rule. Report the empty selection. A source with no outgoing occurrences still counts as a source.
4. Otherwise return `satisfied` within the stated static analysis scope.

Severity never changes a predicate. For a full check, an error-level violation or binding error blocks acceptance. A confirmed warning alone
does not. Strict CI additionally blocks relevant indeterminacy, including incomplete coverage that could hide further violations. Ordinary
evaluation must expose uncertainty even when the caller permits it. Invalid documents, malformed output and failed analysis cannot produce a
successful conformance verdict. Section 8 defines how a comparison treats pre-existing findings and changes in coverage.

### 6.7 Validation and counterexamples

Apply validation in four stages. Diagnostics identify the stage and affected property path, plus the constraint ID or source location when
available. Stop evaluation for an unreadable document or invalid policy. A binding error must remain visible even when independent rules can
still be evaluated.

1. **Parse.** Enforce the JSON rules in Section 5.1 before duplicate keys can be lost.
2. **Check shapes.** Use strict Zod schemas for required fields, types, enum values, non-empty alternatives and the closed operator shapes.
   Reject unknown keys even inside nested objects.
3. **Resolve references.** Check unique IDs, every referenced component, dimension, value and interface, and statically incompatible
   endpoint combinations. These checks require no implementation graph.
4. **Bind.** Apply Sections 5.2–5.5 to the selected source inventory. Distinguish invalid mappings from planned but empty declarations. An
   empty target selection emits a diagnostic without rewriting the operator's predicate.

For static endpoint checks, consider each selected relationship separately. Intersect the possible sources with `from` and the possible
destinations with `to`, respecting the scope. A `name` requires a declaration, `package` requires a package, and file, owner or
classification predicates require a file-backed endpoint. Only governed file-backed sources participate. An external scope admits only
package targets. Both ownership scopes need file-backed endpoints. `access-through` requires a file source. Apply these additional language
checks against the relationship semantics of the bundled dependency.

- `IMPORTS` originates at a file and reaches a file or package. Only imports can target a package.
- `TESTS` originates at a file and reaches a supported callable or constructor.
- `IMPLEMENTS` originates at a class. `EXTENDS` originates at a class or interface. For example, a function cannot implement an enum.
- Reject any other provably impossible combination. Keep uncertain combinations if the kind alone cannot decide them. The absence of a
  particular instance in today's project is never evidence of static impossibility.

Reject a rule with no possible pair across all its selected kinds. For a mixed `allow-only`, a kind that can enter the candidate scope but
cannot match the destination will reject every such occurrence. Issue `UNREACHABLE_RELATIONSHIP_TARGET` for each such kind while preserving
the original predicate. Apply this check to default kinds too. A kind that cannot enter the candidate scope needs no warning. For example,
`scope: "all"` with a package destination and both `IMPORTS` and `CALLS` rejects local calls. Use `scope: "external"` and `IMPORTS` to
constrain only package imports.

The following fragments are deliberately invalid. Each replaces the indicated field or object in an otherwise valid document.

| Invalid input                                                                                | Required rejection                                    |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Root members `"version": 1, "version": 1`                                                    | Duplicate key during parsing, even with equal values. |
| Root field `"version": "1"`                                                                  | Wrong type.                                           |
| Selector `{"all": true, "component": "orders"}`                                              | Universal selector combined with another predicate.   |
| Selector `{"component": []}`                                                                 | Empty choice.                                         |
| Selector `{"classification": {"layer": "domian"}}` in Commerce                               | Unknown value in a declared dimension.                |
| Component `{"include": ["../shared/**"]}`                                                    | Parent traversal in a pattern.                        |
| Interface `{"component": "orders", "entryPoints": ["src/orders/*"]}`                         | Wildcard in an exact path.                            |
| Relationship `{"kind": "CALLS", "importKind": "runtime"}`                                    | Import attribute on another kind.                     |
| Rule `{"id":"a","type":"allow-only","from":{"all":true},"to":{"component":"orders"}}`        | Missing explicit relationship scope.                  |
| Rule `{"id":"b","type":"access-through","from":{"kind":"class"},"interface":"payments-api"}` | Class cannot originate a file import.                 |
| Rule `{"id":"c","type":"acyclic","from":{"all":true}}`                                       | Operator does not accept `from`.                      |

Version 1 has no `require` operator, transitive selector, arbitrary Boolean expression, template expansion, nested ownership, executable
predicate or policy exception. An implementation must reject unsupported syntax rather than reinterpret it as a weaker policy. Historical
debt in Section 8 is a comparison decision, never an implicit exception.

## 7. Evidence, uncertainty and reporting

A confirmed violation and incomplete coverage can coexist. The evaluator should retain both. For each applicable constraint, a confirmed
counterexample establishes a violation. If none is established and a known gap could change the answer, the result is indeterminate.
Otherwise Section 6.6 distinguishes satisfied constraints from inapplicable ones. Section 9.3 distinguishes an invalid
policy (`invalid-specification`, exit 2) from failed analysis or unusable analyser output (`operational-error`, exit 4).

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

Compare a multiset of findings under one fixed policy. A multiset retains how many times each key occurs. Prefix every key with the
constraint ID and operator. Use semantic endpoint identities from the snapshot with architectural paths rebased to the same root. Preserve
declaration IDs, resolved package names and component IDs. Locations, diagnostic prose, witness ordering and severity are never identities.

| Finding                    | Remaining key and unit counted                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forbid` or `allow-only`   | Source, target, relationship kind and any attributes explicitly tested by the rule. Count distinct qualifying evidence occurrences.                                          |
| `access-through`           | Importer, interface ID and resolved destination file. Count each bypassing import site.                                                                                      |
| `acyclic`                  | Compare distinct ordered owner pairs participating in a selected cycle. Count each pair once. Report sorted group membership separately so merges and splits remain visible. |
| Mapping or interface error | Diagnostic code, architectural path and relevant dimension or interface ID. Compare candidate owners and values as details.                                                  |
| Coverage gap               | Affected rule or mapping obligation, file, relationship kind where available and reason. Track separately from confirmed findings.                                           |

For a comparable key with baseline count `b` and candidate count `h`, report `min(b,h)` persistent, `max(0,h-b)` introduced and `max(0,b-h)`
resolved occurrences. Grouping for display must not change these counts. One additional illegal call counts even if another identical call
already exists. If a move or rename breaks identity, show removal and addition unless continuity can be established. Do not infer continuity
from a shared name alone.

Compare counts only where both snapshots support the conclusion. Lost resolution can make a disappearance uncertain. A gap in the baseline
can make a newly visible occurrence uncertain too. Preserve confirmed findings even when their change classification is uncertain. A
change-only check blocks introduced errors, including a replacement violation with no net count increase. Strict enforcement additionally
blocks uncertain comparisons. Existing findings remain visible. Invalid inputs and binding failures prevent a clean comparison.

### 8.3 Policy changes

For `-diff`, read the approved `daggerwing.json` at the project root in the base revision and apply it to both endpoints. Use the same
project-relative location for staged, working-tree and patch comparisons. Invoke the CLI at the project root even when the Git repository
root is higher. The working copy of the policy cannot replace a missing or invalid baseline. A missing baseline policy is an explicit error.
A candidate deletion, edit or invalid replacement of the policy must be reported separately and cannot weaken the baseline check. Record the
base revision, resolved tree and policy identity with the result.

Report project configuration changes separately from policy changes, including inherited configuration when known. Compare source inventory,
scope, owners, classifications and coverage at both endpoints. Distinguish files added or deleted in Git from existing files entering or
leaving compiler analysis or architectural scope. A confirmed source deletion can resolve a finding when its dependency is gone. If a file
merely drops out of analysis or the reason cannot be established, record uncertain coverage. A changed `tsconfig.json` that hides a
directory cannot earn a repair. Failure to analyse the selected project stops comparison. A separate policy review can hold the candidate
implementation fixed and compare both policies to isolate their effects.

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

### 9.1 Phase I command contract

The standalone `daggerwing -help` flag prints plain-text usage and exit codes from any directory and exits with code 0.
It reads no policy and starts no analysis. The JSON report contract below applies to all other invocations.

Run exactly one of `daggerwing -validate` or `daggerwing -inspect [-strict]` from the TypeScript project root. Reject missing, repeated,
combined or unknown options and positional arguments. There is no policy path option. Read the policy once and use that document for the
entire invocation.

- `-validate` performs parsing, structural checks and semantic checks from Section 6.7. A structurally and semantically valid policy
  succeeds even before the project configuration or source files exist. Never launch Metalmark or require an implementation inventory.
- `-inspect` performs the same checks first. Only after they succeed, invoke Metalmark with `-graph -include-unresolved` and `-project`
  pointing to the root-relative project selection. Bind elements, classify files, inspect entry points and report selector matches. Do not
  execute the Phase II constraint operators. A successful child exit can carry diagnostics. Preserve them and distinguish incomplete
  evidence from process failure.
- `-strict` blocks inspection on gaps in architectural mapping coverage. Keep external mapper execution disabled in both modes.

The table gives the exit code for each condition in isolation. When conditions coexist, apply Section 9.3 in precedence order.
For example, `scope.unassigned: "ignore"` suppresses the ownership diagnostic, but strict inspection still blocks if the unknown
owner prevents Daggerwing from deciding whether a classification is required.

| Inspection condition                                                    | `-inspect` | `-inspect -strict` |
| ----------------------------------------------------------------------- | ---------- | ------------------ |
| Unassigned file with `scope.unassigned` set to `ignore` or `warning`      | 0          | 0                  |
| Unassigned file with `scope.unassigned` set to `error`                    | 1          | 1                  |
| Ambiguous ownership or missing required classification                   | 1          | 1                  |
| Indeterminate classification coverage or entry-point readiness           | 0          | 3                  |
| Zero governed files or an incomplete source inventory affecting mapping  | 0          | 3                  |
| Empty individual component or absent optional classification             | 0          | 0                  |
| TypeScript diagnostic or unresolved call unrelated to mapping            | 0          | 0                  |

### 9.2 Daggerwing reports

Write exactly one UTF-8 JSON object to stdout, including on failure. Keep child stderr and operational log text off stdout. A machine
consumer can decide the outcome from `status`, the exit code and structured diagnostics without parsing log text. The following examples
define Daggerwing's output. They do not duplicate Metalmark's report format.

```json
{
	"command": "validate",
	"reportVersion": 1,
	"status": "success",
	"specification": { "path": "daggerwing.json", "version": 1 },
	"diagnostics": []
}
```

Every Phase I report includes these five fields. `command` is `validate` or `inspect`, or null when no single command was selected.
`specification.path` is always `daggerwing.json`. Its version is null until a supported version is established. Output nulls are distinct
from the prohibition on nulls in the input language. Only a completed inspection adds `project`, `summary`, `files`, `components`,
`classifications`, `interfaces` and `selections`. Include these even when binding errors exist. If inspection could not run, omit them
rather than reporting a fictitious empty inventory.

For the minimal policy in Section 5.1 and a single `src/empty.ts` containing only `export {};`, the expected result is

```json
{
	"command": "inspect",
	"reportVersion": 1,
	"status": "success",
	"specification": { "path": "daggerwing.json", "version": 1 },
	"project": "tsconfig.json",
	"summary": {
		"sourceFiles": 1,
		"governedFiles": 1,
		"assignedFiles": 1,
		"unassignedFiles": 0,
		"ambiguousFiles": 0,
		"collisionFiles": 0
	},
	"files": [
		{
			"file": "src/empty.ts",
			"scope": "governed",
			"ownership": { "state": "assigned", "candidates": ["app"] },
			"classifications": {},
			"declarations": []
		}
	],
	"components": [{ "id": "app", "files": ["src/empty.ts"] }],
	"classifications": [],
	"interfaces": [],
	"selections": [],
	"diagnostics": []
}
```

Count unique inventoried file identities. Partition governed files into assigned, unassigned, ambiguous and collision counts, with
collisions taking precedence. Include every inventoried file, even outside scope. Use the Section 5.3 scope labels. For a collision include
the original source identity as `sourceId` and use ownership state `collision` with no candidates. Outside governance set `ownership` to
null and `classifications` to an empty object. Each governed dimension maps its ID to `{state, candidates}` using Section 5.4. List the IDs
of contained declarations in `declarations`.

| Collection        | Required record contents                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `components`      | One `{id, files}` per component. List only uniquely assigned paths. Include empty components.                                                                                                                            |
| `classifications` | One record per dimension with `id` and counts `assigned`, `absent`, `missing`, `ambiguous` and `undetermined` summing to the governed count. Count unavailable bindings as undetermined.                                 |
| `interfaces`      | One `{id, component, entryPoints}` per interface. Each entry is `{file, state}` with state `bound`, `planned`, `missing`, `invalid` or `undetermined` according to Section 5.5.                                          |
| `selections`      | One `{constraint, side, matches, uncertain}` per explicit element selector. Use `from` or `to` for side. Count distinct definite and possible-only elements before relationship traversal. Include inventory-only files. |
| `diagnostics`     | One record per issue as defined below. Preserve original Metalmark diagnostics within their corresponding records.                                                                                                       |

Evaluate each selector independently over governed file-backed elements for `from` and all known elements for `to`. Count each
distinct element once in `matches` if the predicate is true or in `uncertain` if it is unknown. Apply no relationship, operator or
constraint-scope filters to these counts. In Commerce, the `from` selector of `payments-entry` has two matches and zero uncertain
elements. Both `src/orders/CancelOrder.ts` and its `cancelOrder` function belong to Orders. Only the file can originate an
`IMPORTS` occurrence when Phase II evaluates the rule.

Sort records by ID, paths by normalised path then source identity, selections by constraint then side, and alternatives by value. Sort
diagnostics by stage order, code, property path, file, line and column, with absent fields first. Use Unicode code-point ordering for
strings and numeric ordering for coordinates. Break remaining ties by the ordered field values. Preserve input array positions in diagnostic
pointers. Equivalent reordered specifications must yield the same decisions.

### 9.3 Diagnostics and exit status

A diagnostic requires `code`, `stage`, `severity` and `message`. Codes are stable uppercase identifiers. Use `info`, `warning` or `error`
for diagnostic severity. Include a JSON Pointer in `path` when a policy property is involved, a root-relative `file` for source problems,
one-based `line` and `column` when known, and relevant `constraint`, `dimension`, `interface` or `candidates` for binding details. Omit
inapplicable fields. Use `coverageGap: true` for uncertainty affecting the requested operation. Include the original record as `origin` for
an analyser diagnostic. A compiler error does not by itself establish an architectural violation or a failed subprocess.

| Stage, in processing order | Diagnostic examples                                                                                             | Treatment                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `invocation`               | `INVALID_ARGUMENTS`, `POLICY_NOT_FOUND`                                                                         | Reject invalid usage or a missing root policy.                                                       |
| `parse`                    | `INVALID_JSON`, `DUPLICATE_KEY`, `INVALID_ENCODING`                                                             | Specification error.                                                                                 |
| `structure`                | `UNKNOWN_PROPERTY`, `INVALID_VALUE`, `UNSUPPORTED_VERSION`                                                      | Specification error.                                                                                 |
| `semantics`                | `DUPLICATE_ID`, `UNKNOWN_REFERENCE`, `IMPOSSIBLE_ENDPOINTS`                                                     | Specification error. Partial incompatibility in an allowlist is a warning under Section 6.7.         |
| `analysis`                 | `ANALYSIS_FAILED`, `INVALID_OUTPUT`, `ANALYSER_DIAGNOSTIC`                                                      | Failed invocation or unusable output is operational. Preserve valid analyser diagnostics separately. |
| `binding`                  | `PATH_COLLISION`, `AMBIGUOUS_OWNER`, `CLASSIFICATION_CONFLICT`, `REQUIRED_VALUE_MISSING`, `INVALID_ENTRY_POINT` | Binding error. Keep independent mappings visible.                                                    |
| `binding`                  | `UNASSIGNED_FILE`                                                                                               | Apply the configured error, warning or suppression.                                                  |
| `binding`                  | `EMPTY_COMPONENT`, `PLANNED_ENTRY_POINT`, `EMPTY_SELECTION`                                                     | Information. Absence of an optional classification needs no individual diagnostic.                   |
| `binding`                  | `MISSING_ENTRY_POINT`                                                                                           | Error for an implemented component.                                                                  |
| `binding`                  | `EMPTY_SCOPE`, `UNCERTAIN_COVERAGE`                                                                             | Coverage warning. Blocks strict inspection.                                                          |

When several outcomes coexist, use the first applicable row below. Include all diagnostics obtained before a necessary stop. Later commands
share these exit categories. Phase I never reports a relationship violation.

| Exit | Status                  | Condition                                                                                                               |
| ---- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 4    | `operational-error`     | Invalid usage, I/O failure other than a missing policy, failed analyser or unusable output.                             |
| 2    | `invalid-specification` | Missing root policy, malformed document or invalid declaration. Stop before analysis.                                   |
| 1    | `failed`                | Binding error, including an unassigned file at error severity, or an enforced architectural violation in a later phase. |
| 3    | `indeterminate`         | Strict enforcement with relevant incomplete coverage and no higher-priority failure.                                    |
| 0    | `success`               | Operation completed with none of the above. Warnings and informational diagnostics remain visible.                      |

## 10. Cost, reproducibility and limits

The initial evaluator should index files, owners and relationships in memory. Constructing a component graph from a selected set of edges
takes linear time in the size of that input. Finding strongly connected components is also linear in the projected graph. Total cost
includes compiler analysis, JSON transport, selector matching, the number of applicable constraints and evidence formatting.

The subprocess adapter should consume stdout incrementally, keep stderr separate and reject truncated or malformed output. Streaming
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
comparative studies separate from these functional release criteria.

### Phase I — Specification and architectural mapping

**Objective.** A developer can verify that the policy is well formed and see exactly which implementation elements it governs before
enabling enforcement.

**Deliverables**

- A TypeScript CLI with `-validate` and `-inspect`, a version 1 Zod specification and a locally distributed JSON Schema. Include the
  Commerce example from Section 5.6 as a runnable fixture.
- A subprocess adapter for the installed Metalmark dependency. Request `-graph -include-unresolved`, validate the JSON report and retain
  source inventory, locations, relationship evidence and diagnostics.
- Scope and path matching, unique component ownership, independent classification dimensions, selector binding and interface entry-point
  checks. Report mapping errors separately from invalid policy and analyser failures.

**Acceptance criteria** — `npm run audit -- phase-i`

Each row requires every listed observation. Pair accepted inputs with rejected or deliberately unchanged controls. Run the Commerce policy
and source inventory in Sections 5.6–5.7 as the shared positive fixture. For I.10 verify the `payments-entry` selector counts in
Section 9.2. For I.13 test both modes for every condition in Section 9.1, including the interaction with ignored ownership.

| ID   | Required observation                                                                                                                                                                                                                          |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I.1  | Parse valid UTF-8. Reject malformed bytes, unpaired surrogates, comments, trailing commas and duplicate keys at any depth, including escape-equivalent spellings. Accept a valid surrogate pair.                                              |
| I.2  | Exercise every shape and operator, required field, enum, identifier, default and non-empty operand. Reject unknown nested fields, unsupported versions, coercions and forbidden operator fields. Allow empty constraints.                     |
| I.3  | Resolve forward references and locally scoped value IDs. Reject duplicate constraint IDs and unknown component, dimension, value or interface references. Identify the property path.                                                         |
| I.4  | Run at the project root. A missing local policy fails even with a valid ancestor policy. Reject `-config` and an authored parent path. Validate without a compiler or implementation. Inspect both default and nested project configurations. |
| I.5  | Verify rebasing, case, dotfiles, Unicode `?`, `*`, zero and multiple `**` segments, literal punctuation and exclusion precedence. Reject invalid paths and embedded double stars. Preserve reported identities and diagnose collisions.       |
| I.6  | Run the direct Metalmark dependency on Commerce and on a graph exceeding 1 MiB. Preserve diagnostics on successful exit. Reject invalid or truncated output and subprocess failure without inventing an empty project.                        |
| I.7  | Include a node-less source. Distinguish excluded, outside-root and unmatched files. Omitted scope and empty scope object agree. Zero governed files warns and blocks strict inspection.                                                       |
| I.8  | Verify all three ownership states, collision handling and each unassigned setting. Retain all candidates, preserve declaration inheritance across re-exports and keep independent bindings visible after an error.                            |
| I.9  | Bind two dimensions independently. Exercise absent, missing, assigned, ambiguous and undetermined states, empty `requiredFor`, restricted owners and exclusions. Counts reconcile even when exclusions match classified files.                |
| I.10 | Exercise every selector property, AND and OR composition, universal selection and empty matches. Reject impossible endpoint pairs. Warn on partially impossible allowlists without rejecting valid mixed rules or a future component.         |
| I.11 | Bind exact, normalised entry paths. Distinguish planned, implemented but missing, uncertain, excluded, unassigned and incorrectly owned entry points. Reject wildcards.                                                                       |
| I.12 | Confirm stage, code, severity, context and coverage for each diagnostic class. Retain analyser evidence and distinguish an unrelated type error from unavailable source coverage.                                                             |
| I.13 | Check both commands against Section 9, including all five exits, precedence, single-object stdout, separate stderr and absent inventory on failure. Verify warning-only success and strict coverage failure.                                  |
| I.14 | Generate the local editor schema, verify its dialect and compare its structural decisions with Zod across positive and negative fixtures. Document checks that require the document reader or semantic validator.                             |
| I.15 | Repeat validation and inspection offline after installation. Identical inputs produce identical reports. Reordering declarations, alternatives or evidence preserves decisions. Confirm no writes to the analysed project.                    |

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

Additionally, II.5 must cover a callback with no local target, a known external destination, a fallback path with duplicate evidence and a
computed import with a declaration context. Verify that an ambiguous owner never produces a speculative cycle.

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

Also exercise III.3–III.6 with repeated occurrences, changed ownership, deletion versus removal from the compiler inventory, and separate
policy and TypeScript configuration edits. Verify policy selection for committed, staged, working-tree and patch comparisons. A missing
baseline policy must never silently select the candidate.

### Phase IV — Pre-implementation guidance and MVP release

**Objective.** A human or coding agent can ask what a proposed change must satisfy, then verify the completed change using the same policy
and evaluator.

**Deliverables**

- `-explain` for existing and proposed paths, with predicted ownership, classifications, applicable constraints, rationales and approved
  entry points.
- `-query` for proposed relationships. Distinguish permitted, prohibited, unconstrained and indeterminate decisions. Identify checks that
  require a concrete target or a current graph.
- A distributable npm CLI with all six commands from Section 9, local schema, example policies, machine-readable report documentation and a
  worked agent and CI workflow. Record the Metalmark release used and its Node.js requirements.

**Acceptance criteria** — `npm run audit -- phase-iv`

| ID   | Required observation                                                                                                                                                                                                                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IV.1 | Explain a proposed `src/orders/CancelOrder.ts` before it exists. Predict its owner and relevant rules without starting Metalmark. After creating the file, `-inspect` agrees with the prediction. Flag an ambiguous proposed path.                                                                                   |
| IV.2 | A component-only Orders-to-Payments import query identifies the approved entry point and outstanding checks. A concrete deep import is prohibited. An unrelated relationship with no governing rule is unconstrained.                                                                                                |
| IV.3 | A proposed import that would close a cycle remains undecided on that check without a graph. Given the graph, identify the cycle and verify that evaluating the equivalent patch produces the same rule ID and component path up to rotation.                                                                         |
| IV.4 | Run the refund task end to end. Capture the relevant guidance, reject a patch that redirects the call and accept a corrected patch. All three reports identify the same policy. No LLM or network service participates in the verdict.                                                                               |
| IV.5 | Install the packed release into a clean fixture with its declared dependencies. With network access disabled after installation, run all six commands from the fixture project root outside the development checkout. Verify JSON output, exit statuses and that the analysed source and Git index remain unchanged. |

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
| V.1 | Use a supported virtual function move that yields a resolved prohibited dependency. Compare it with an equivalent manual patch. Require the same architectural regression and record the transformation mode.                                              |
| V.2 | A permitted rename within a component introduces no architectural violation. An experiment with compiler errors reports those separately from any architectural findings. A rejected transformation yields no conformance verdict for the proposed state.  |
| V.3 | Detect an evidence-only change in paired graph fixtures even when the compact graph delta is empty. Reject a missing or malformed virtual graph. Confirm that successful and failed experiments preserve source contents, untracked files and index state. |

Use separate controls for a rewritten import and an unchanged caller reached through a redirected export. Verify both against equivalent
snapshots. If a move leaves an unresolved reference, assess lost evidence instead of asserting a resolved boundary crossing. The
unchanged-caller control can use a patch when the transformation cannot preserve the caller.

## 12. Conclusion

The refund example gives Daggerwing a concrete test of usefulness. A reviewer should be able to see that an unchanged caller acquired a
direct dependency on a provider, that the import still used the approved entry point and that a specific architectural decision explains why
the change matters.

Metalmark already supplies the kinds of implementation evidence needed to investigate that question. Daggerwing's responsibility is to make
the decision explicit, evaluate it consistently across snapshots and explain the limits of the result. Its value will depend on whether
developers can maintain those decisions at a lower cost than repeatedly rediscovering them during review.
