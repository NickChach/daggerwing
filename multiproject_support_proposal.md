# Native multi-project support in Daggerwing

**Architecture proposal · Draft for review · No implementation included**

## 1. Decision

Allow one `daggerwing.json` to select several TypeScript configurations in the same repository. Give each source file one architectural
identity while retaining every compiler interpretation of that file. A component can span projects, and a project can contain several
components.

Daggerwing would analyse each configuration through the existing Metalmark CLI, reconcile the source inventories, bind the policy once
and evaluate each compiler graph separately. A single report would explain which projects established each finding and which left gaps.
Every confirmed cycle would have a complete witness in one project.

The proposal retains policy version 1, the singular `project` property, the default `./tsconfig.json` and existing single-project reports.
Policies using the new `projects` property would opt into report version 2. Metalmark would remain independent of Daggerwing.

The main trade-off concerns cycle detection. Two projects may show opposing dependencies without either compiler seeing a cycle. The
proposed guarantee covers each selected compiler interpretation. A claim about cycles in a deployed system assembled from separately
compiled packages would require additional evidence about how those packages compose.

## 2. Evidence from Metalmark

Metalmark's root `tsconfig.json` selects the engine, CLI and dashboard server under `src/` with NodeNext semantics. Its
`visualiser/tsconfig.json` selects the Next.js frontend using ESNext modules, Bundler resolution and React JSX. The frontend consumes
graph algorithms and public reporting contracts from the core. Its compiler follows transitive dependencies well beyond those imports.

Metalmark's existing policy selects the root configuration and limits scope to `src/**`. Selecting both projects would make the frontend
inventory available. Governing the frontend also requires expanding scope and assigning its files to components.

### Observed inventories

The investigation used Daggerwing's installed Metalmark 0.7.1 CLI from the Metalmark repository root. Both reports passed Daggerwing's
existing JSON adapter. The commands can be repeated in a checkout with the same dependencies and the executable on PATH.

```sh
metalmark -graph -include-unresolved -project tsconfig.json
metalmark -graph -include-unresolved -project visualiser/tsconfig.json
```

| Measurement | Core | Visualiser |
|---|---:|---:|
| Source files | 149 | 179 |
| Graph edges | 5,323 | 5,964 |
| Raw unresolved records | 3,719 | 4,062 |
| Graph JSON, decimal MB | 5.73 | 6.42 |
| Elapsed time in one sequential run | 22.2 s | 19.4 s |
| Analyser diagnostics | 0 | 0 |

Rebasing each inventory to the policy directory produced **195 distinct paths across 328 memberships**. The core had 16 exclusive files,
the visualiser had 46 and the two shared 133. Four visualiser paths were under `.next/`. Generated files can change between checkouts.
These measurements illustrate the scale of overlap. Acceptance tests should calculate expected inventories from their own inputs.

The visualiser graph independently established the following imports.

| Source relative to the policy | Resolved file relative to the policy |
|---|---|
| `visualiser/report-model/load-repository-report.ts` | `src/reporting.ts` |
| `visualiser/report-model/call-view.ts` | `src/graph/dependency-graph.ts` |
| `visualiser/components/impact-canvas/flow-graph.ts` | `src/graph/dependency-graph.ts` |
| `visualiser/components/impact-canvas/flow-graph.ts` | `src/graph/dependency-reachability.ts` |

The first import was type-only, resolved by TypeScript at line 1, column 72. That single graph supplies both endpoints needed to check a
frontend consumer against a core reporting interface. No traversal between graphs is necessary.

A comparison of 761 common import sites found matching target paths or package names and resolution methods. The comparison used rebased
source path, position, import kind and specifier. It says nothing about sites seen by only one compiler or the equivalence of other
relationship kinds. Dedicated fixtures must exercise divergent resolutions. Raw unresolved counts likewise do not measure policy gaps.
Daggerwing filters them for relevance to the selected constraints.

### Sufficiency of the current CLI

The [Metalmark adapter](src/metalmark.ts) already validates the requested `configPath`, `sourceFiles`, nodes, edge evidence,
unresolved sites, optional call implementations and diagnostics. It checks endpoint references and evidence locations. Daggerwing can
attach the requested configuration to each validated graph and retain its original IDs. No new Metalmark command, library API or
Daggerwing-specific output is needed.

This evidence cannot establish universal symbol identity, compatibility between graphs, equivalence between a package or declaration
file and another project's implementation, or an atomic snapshot across separate live runs. The governed inventory is limited to
sources reported by the selected compilers. A clean check cannot certify files absent from every inventory.

## 3. Policy language

Add an optional non-empty array of literal configuration paths. The following complete example simplifies Metalmark's component model
to illustrate project selection and public access. A real migration should extend Metalmark's existing components, classifications,
interfaces and constraints. The exclusions here are policy choices for generated files.

```json
{
  "version": 1,
  "name": "Metalmark",
  "projects": ["./tsconfig.json", "./visualiser/tsconfig.json"],
  "scope": {
    "include": ["src/**", "visualiser/**"],
    "exclude": ["visualiser/.next/**", "visualiser/next-env.d.ts"],
    "unassigned": "error"
  },
  "components": {
    "core": {
      "include": ["src/**"],
      "exclude": ["src/reporting.ts", "src/reporting/**"]
    },
    "reporting": {
      "include": ["src/reporting.ts", "src/reporting/**"]
    },
    "visualiser": {
      "include": ["visualiser/**"]
    }
  },
  "interfaces": {
    "public-reports": {
      "component": "reporting",
      "entryPoints": ["src/reporting.ts"]
    }
  },
  "constraints": [
    {
      "id": "visualiser-public-reports",
      "type": "access-through",
      "from": { "component": "visualiser" },
      "interface": "public-reports"
    },
    {
      "id": "core-independence",
      "type": "forbid",
      "from": { "component": ["core", "reporting"] },
      "to": { "component": "visualiser" }
    },
    {
      "id": "component-acyclicity",
      "type": "acyclic"
    }
  ]
}
```

### Selection and validation

| Policy input | Selected configurations | Report contract |
|---|---|---|
| Both properties omitted | `tsconfig.json` | Existing version 1 |
| `project` only | The given path | Existing version 1 |
| `projects` only, one item | The given path | Version 2 |
| `projects` only, several items | Each distinct path | Version 2 |
| Both properties, an empty array or repeated normalised paths | Invalid specification | Validation diagnostic |

Keep the existing closed Zod grammar, required non-empty `components` and required `constraints` array. Use the existing Path grammar
for each configuration. Reject absolute paths, drive prefixes, backslashes, traversal, embedded dot segments, empty segments, NUL,
wildcards and non-string values. Strip one permitted leading `./` and preserve case. Reject duplicates such as `./tsconfig.json` and
`tsconfig.json` at the later array index, identifying the earlier occurrence. Reject simultaneous properties even if they agree.

Generate the editor schema from the policy grammar. Express non-empty arrays and mutual exclusion in the generated schema. Runtime
validation must also detect equivalent spellings since literal JSON uniqueness cannot express that comparison.

`-validate` reads only the policy. Missing configurations, inaccessible projects and compiler errors belong to inspection or checking.
Normalise valid selections into a deterministic list keyed by configuration path, retaining the authored form for report compatibility
and original JSON pointers for diagnostics. Reordering valid inputs must preserve decisions and canonical report order.

Keep explicit selection. Do not discover workspaces, expand globs, traverse project references automatically or introduce project-specific
policy overrides. A solution-only configuration may identify references without supplying their implementation inventories. Preserve
Metalmark's `SOLUTION_CONFIG` diagnostic and direct the author to select the relevant implementation configurations explicitly.

### Versioning

The addition leaves every existing valid policy's selection and meaning intact. Keep **policy version 1** and document the minimum
Daggerwing release that supports `projects`. Older readers reject the unknown property under the closed grammar. That prevents silent
fallback to the root project.

Report consumers face a different compatibility problem. A singular `project` cannot describe several outcomes or partial results.
Use **report version 2** for the plural form, including a one-item array. Keep version 1 for the default and singular forms. Failures
before the selection form can be established can use the existing error envelope. Maintain one internal evaluation model and test both
serialisers. The cost is supporting two output contracts until a separate report migration is warranted.

## 4. Architecture and data flow

```text
                       Validated policy
                              |
                  Selected configuration paths
                      /                  \
             Metalmark A              Metalmark B
               Graph A                  Graph B
                  |                        |
                  +--- source inventories -+
                              |
                 Shared architectural mapping
                  /                        \
       Graph A + local bindings    Graph B + local bindings
                  |                        |
          Rule decisions A          Rule decisions B
                  \                        /
                 Aggregate decisions and coverage
                              |
                       One CLI report
```

The two branches show independent compiler contexts. Execute them sequentially at first. Collect an outcome for each selection,
including failures. Reconcile inventories before deciding ownership, interface availability or empty selections. Construct each
evidence index using only that project's observations and references to the shared mapping.

| Domain concept | Identity or contents | Responsibility |
|---|---|---|
| Project analysis | Normalised configuration path, outcome, graph and diagnostics | Track requested and available evidence |
| Architectural inventory | Rebased path to file record and memberships | Count each architectural file once |
| File record | Path, scope, owner and independent classifications | Hold shared policy decisions |
| Project membership | Project, original source ID and observed declarations | Retain compiler-specific observations |
| Project bindings | Local source lookup, component members and inventory gaps | Connect one graph to shared file records |
| Project evidence | Local endpoints, occurrences, unresolved sites and analysis gaps | Bound dependency reasoning to one context |
| Project evaluation | Constraint, applicability, violations and coverage | Explain a decision in one graph |
| Aggregate evaluation | Constraint, grouped findings, project outcomes and gaps | Decide the architecture-wide result |

### 4.1 File identity and membership

The directory containing `daggerwing.json` remains the architectural root. Keep the current working-directory lookup and avoid searching
ancestors or inferring the root from Git. For each validated graph, resolve reported source paths against the directory containing its
reported configuration, then rebase to the architectural root. Retain the original source identity alongside the normalised path.

| Configuration | Reported source | Architectural path |
|---|---|---|
| `tsconfig.json` | `src/reporting.ts` | `src/reporting.ts` |
| `visualiser/tsconfig.json` | `../src/reporting.ts` | `src/reporting.ts` |
| `visualiser/tsconfig.json` | `report-model/report.ts` | `visualiser/report-model/report.ts` |

The first two rows refer to one file with two memberships. Identical raw spellings under different configuration directories can resolve
to distinct files. Use case-sensitive lexical paths, slash separators and whole-segment containment. Keep symlink aliases as reported
unless the analyser establishes equivalence. Never reconstruct opaque Metalmark IDs from policy paths.

Build the inventory from `sourceFiles`. A file containing only `export {};` still needs an owner. A graph-only endpoint, guessed path or
standalone document does not establish inventory membership. Outside-root files remain observable targets and cannot be governed by
`**`. Apply all scope, component, classification, requirement, selector and entry-point paths relative to the policy directory.

Deduplicate repeated identical source IDs within a graph. If distinct source identities in that graph collapse onto one path, retain the
IDs, report `PATH_COLLISION` with project provenance and withhold a unique binding. An ordinary observation in another graph cannot
repair that collision. Ordinary overlap across projects is expected and does not trigger a collision.

### 4.2 Architectural binding

Resolve scope, ownership and each classification dimension once per architectural path. Count the file once in component membership
and emit each distinct mapping problem once. Preserve unassigned, ambiguous, missing and undetermined states. Ignoring an unassigned
warning does not supply an owner.

Bind public entry points against the reconciled inventory. An entry point must be governed and uniquely owned by the declared component.
A missing entry point for a known implemented component is an error when the relevant inventory is complete. An unimplemented component
may have planned entry points. If missing evidence could change either conclusion, use `undetermined`. A known wrong owner remains
invalid. A project that never contains the component need not contain its entry point.

Evaluate selector matches against the appropriate local elements. Summarise unique architectural file matches separately from
project-specific declarations and other element observations. Retain uncertain matches, including guessed targets. Emit
`EMPTY_SELECTION` only when aggregate evidence establishes no matches or uncertain candidates and no relevant inventory gap remains.
Apply the same caution to empty-component claims.

### 4.3 Compiler evidence

Key graph lookups by project and opaque node ID. Keep original IDs through endpoint, call-site and implementation-candidate lookup.
Rebase locations for architectural comparison and presentation, including local declaration and signature locations. Preserve the
original analyser diagnostic in `origin`.

For example, two configurations can resolve the same import of `@platform/storage` in `shared/service.ts` to `server/storage.ts` and
`browser/storage.ts`. Preserve both observations. A permitted server destination cannot excuse a forbidden browser destination.
A successful resolution in one project cannot settle an unresolved import in another.

Retain import kind, specifier, resolution, source position, endpoint identities and project provenance. Keep relative-path guesses,
dynamic calls, implementation candidates and parser or mapper limitations local to their originating graph. A file in another project's
inventory cannot upgrade a guessed relationship to a confirmed one. Exhaustive call candidates may bound uncertainty. They add no
confirmed edges.

## 5. Conformance

### Direct constraints

Evaluate `forbid`, `allow-only` and `access-through` for every eligible occurrence in each project. Ownership determines the component
boundary. Compiler membership identifies the context establishing the occurrence. Preserve existing source eligibility, selector logic,
scopes, relationship defaults and import-kind filters, including explicit selection of `TESTS` and `IPC`.

For example, the visualiser may import the public `src/reporting.ts` file under the example policy. An import of an internal reporting
file violates `access-through`. A potentially relevant unresolved import leaves uncertainty. A globally bound entry point does not
guarantee that every compiler can resolve it. A package node or emitted declaration does not by itself identify a workspace
implementation.

### Cycles

Run the existing strongly connected component analysis separately for each project using its own selected, implemented components.
Keep both the confirmed projection and the possible projection used for uncertainty local to that project.

| Project A | Project B | Architectural conclusion |
|---|---|---|
| Orders → Payments | Payments → Orders | Neither project proves a cycle |
| Orders → Payments → Orders | No cycle | Confirmed violation in A |
| Same confirmed cycle | Same confirmed cycle | One equivalent finding with two independent witnesses |
| Orders → Payments and a possible return | No cycle | Partial if the possible return could close the cycle in A |
| Orders → Payments | Possible Payments → Orders alone | No cycle or coverage gap inferred solely from combining the two |
| Complete cycle | Analysis failed | Retain A's violation and return an operational error |

In the fifth case the fixture must exclude any other possible return within B. A genuine local gap still matters. When fewer than
two selected components have implementation files in a given project, the rule is inapplicable there unless missing evidence could
change that conclusion. Components existing exclusively in different complete inventories cannot make the rule applicable together.

A shared component name or source file is insufficient evidence that graphs compose. Even a traversal that checks adjacent pairs of
edges for a common project can fail if no single project supports the whole witness. Require one context for every edge of a witness.
This guarantee concerns static component dependencies. Separately deployed packages may have other cycles that require explicit
composition evidence.

### Reconciliation of findings

Evaluate before grouping. For a direct violation, compare the constraint, relationship, rebased occurrence, source and destination
identities and relevant import semantics. For declarations use file, kind, name and declaration coordinates where sufficient and
unambiguous. Retain the validated coordinates in the domain model. Never infer equivalence from a symbol name alone.

Group equivalent observations into one architectural finding with sorted project provenance and each observation's original endpoint
IDs. Preserve resolution details within the individual observations. Keep distinct destinations, source positions and constraint IDs
separate. If declaration equivalence cannot be established, retain separate observations and explain the ambiguity. Preserve unresolved
evidence independently of confirmed findings.

For cycle findings compare the constraint, member set and directed internal component edges. Preserve each project's own edge evidence
and witness. Different internal topologies or overlapping groups remain distinct. Grouping must never construct a new witness.

## 6. Coverage, failures and command semantics

Track analysis completion, architectural mapping coverage and constraint coverage independently. A compiler can successfully return a
usable graph while reporting a gap. A shared file can have known ownership and incomplete outgoing dependency evidence in one context.

| Command | Work and coverage |
|---|---|
| `-validate` | Validate policy grammar and semantics without invoking Metalmark |
| `-inspect` | Analyse selections, reconcile inventory, report bindings, memberships, interfaces and selectors |
| `-inspect -strict` | Also block on mapping coverage gaps |
| `-check` | Perform mapping and evaluate constraints, retaining findings and incomplete coverage |
| `-check -strict` | Also block on mapping gaps and partial rule coverage |
| `-check -human` | Present the same decisions and project attribution as JSON, including when combined with `-strict` |

### Aggregate decisions

Apply the following precedence per constraint. Determine coverage independently and mark it partial if any relevant context has a gap.

1. Return `violated` if any project confirms a violation, even with partial coverage.
2. Otherwise return `indeterminate` if missing evidence could affect the decision.
3. Otherwise return `satisfied` if the constraint applies in at least one project.
4. Otherwise return `not-applicable`.

Keep the existing distinction between ordinary compiler diagnostics and evidence limitations. Attribute inventory gaps such as
`TS6053` and `SOLUTION_CONFIG` to their project. Preserve known missing paths and unbounded gaps separately. Evaluate parser and
mapper limitations against affected sources and constraints. A successful analysis elsewhere cannot clear a contextual gap.

If a selected configuration cannot be analysed, continue the remaining selections. Report the failed project and its diagnostic.
Treat the missing inventory as unbounded unless independent evidence limits it. Preserve confirmed findings, mark potentially affected
rules partial and avoid definitive absence claims. When every project fails, return project outcomes and diagnostics without a
fabricated empty mapping. Failed analysis, invalid JSON, mismatched configurations and invalid graph references remain operational
errors in both modes.

Preserve `EMPTY_SCOPE` for an entirely empty governed inventory. For plural policies this proposal also recommends a project-specific
coverage warning when a successfully analysed selection contributes zero governed files. Strict mode would block because an explicitly
selected project can otherwise go unchecked. A project containing only shared governed files participates fully. Intentional exclusion
of an entire project is the trade-off for this proposed default.

### Exit precedence

After invocation and policy validation, operational errors take precedence over confirmed failures, which take precedence over strict
coverage failures. Preserve all available evidence in every case.

| Outcome | Normal exit | Strict exit |
|---|---:|---:|
| Missing or invalid policy | 2 | 2 |
| Operational failure, including one unusable requested analysis | 4 | 4 |
| Binding error or error-level violation | 1 | 1 |
| Relevant coverage gap without a higher-priority outcome | 0 | 3 |
| Complete coverage with warning-only findings or no failures | 0 | 0 |

## 7. Report contract

Emit one JSON object on stdout and keep analyser stderr separate and attributable. Sort projects by normalised configuration path,
files by architectural path, rules by ID and observations by project, site and endpoint. Retain original policy pointers for diagnostics.
The following proposed version 2 fragments illustrate the format. They are design examples, not results from an implemented command.

### Inspection

```json
{
  "command": "inspect",
  "reportVersion": 2,
  "status": "success",
  "specification": { "path": "daggerwing.json", "version": 1 },
  "projects": [
    { "project": "tsconfig.json", "status": "success", "sourceFiles": 149 },
    { "project": "visualiser/tsconfig.json", "status": "success", "sourceFiles": 179 }
  ],
  "summary": { "sourceFiles": 195, "sourceMemberships": 328, "sharedFiles": 133 },
  "files": [
    {
      "file": "src/reporting.ts",
      "scope": "governed",
      "ownership": { "state": "assigned", "candidates": ["reporting"] },
      "projects": [
        { "project": "tsconfig.json", "sourceId": "src/reporting.ts" },
        { "project": "visualiser/tsconfig.json", "sourceId": "../src/reporting.ts" }
      ]
    }
  ]
}
```

The fragment shows one of the files. Full reports retain ownership totals, components, classifications, interfaces, selections,
diagnostics and declaration observations per membership. Count each architectural file once in `sourceFiles`, each distinct
project/file pair once in `sourceMemberships` and each path with multiple projects once in `sharedFiles`. With three or more projects,
the number of shared files need not equal memberships minus unique files. Label totals as partial when inventories are missing.

### Checking

```json
{
  "constraint": "visualiser-public-reports",
  "severity": "error",
  "status": "violated",
  "coverage": "partial",
  "projects": [
    { "project": "tsconfig.json", "status": "not-applicable", "coverage": "complete" },
    { "project": "visualiser/tsconfig.json", "status": "violated", "coverage": "partial" }
  ]
}
```

This example assumes a confirmed private import and a separate relevant unresolved site in the visualiser. Include both in the full
report. Retain the top-level analysis outcomes, one result per constraint, grouped findings, contextual unresolved evidence and
diagnostics. Distinguish an unavailable analysis from an observed inapplicable rule. Keep original analyser records in `origin`.
Attribute architectural diagnostics to the path or interface and contextual diagnostics to the contributing project. A grouped
diagnostic must retain all original records.

Human output should show failed configurations first, then aggregate rule decisions, affected paths, contributing projects and
unresolved sites. Identify the project supporting each displayed cycle witness. Explain the missing evidence behind an indeterminate
result so the user can decide which configuration, import or coverage problem to investigate.

## 8. Component responsibilities

The current [architecture policy](daggerwing.json) already provides suitable boundaries. Keep the existing public entry points and
dependency directions.

| Component | Relevant implementation | Proposed change |
|---|---|---|
| Policy | [Schema](src/policy/schema.ts), [semantics](src/policy/semantics.ts), [document](src/policy/document.ts), [facade](src/policy.ts), [schema build](scripts/build.mjs) | Validate selection, normalise paths, preserve pointers and generate editor schema |
| Application | [Workflow](src/application.ts) | Request each analysis through the injected analyser, collect outcomes, coordinate mapping and checking, decide command status |
| Metalmark | [CLI adapter](src/metalmark.ts) | Validate one graph per request, preserve coordinates, identify analysis failures and keep stderr separate |
| Model | [Shared types](src/model.ts) | Represent project membership, local evidence, coverage and aggregate decisions independently of JSON |
| Mapping | [Inventory and binding](src/mapping.ts), [paths](src/mapping/paths.ts), [selectors](src/mapping/selectors.ts) | Reconcile paths, bind once, construct project-local source lookups, members and gaps, consolidate selection evidence |
| Conformance | [Evaluation](src/conformance.ts), [evidence](src/conformance/evidence.ts), [direct](src/conformance/direct.ts), [cycles](src/conformance/cycles.ts) | Evaluate local projections, determine applicability, reconcile findings and aggregate constraint coverage |
| Reporting | [Reports](src/reporting.ts), [check output](src/reporting/conformance.ts) | Own both report contracts, diagnostic fields, ordering, provenance and human formatting |
| CLI | [Invocation and emission](src/cli.ts) | Update help, supply the analyser, attribute stderr and emit the formatted report and exit code |

In particular, the current `bySource` map and component member lists serve one graph. Reusing the union of members in the cycle
evaluator would incorrectly establish applicability. Construct local views pointing to shared file records. Keep conformance decisions
out of the serialiser and graph reconciliation out of the subprocess adapter.

## 9. Performance and alternatives

The observed sequential compiler time was about 42 seconds before complete Daggerwing mapping and checking. Analyse each distinct
configuration once per invocation. Start sequentially to bound compiler contention and simplify error handling. Reuse shared mapping
records across projects. Retain local endpoint indices and compact evidence, releasing raw data once it is no longer needed. The
existing 256 MiB subprocess output limit applies per graph. Parsed graphs and transformed indices can consume considerably more memory
than their JSON size. Measure peak memory as well as elapsed time before considering concurrency or streaming.

Defer persistent caching. A path or source-content cache alone misses compiler options, inherited configs, resolution inputs, dependency
changes and analyser versions. A check assumes a stable working tree. Use an immutable checkout for CI and document that separate live
invocations cannot guarantee an atomic snapshot.

| Alternative | Benefit | Cost or limitation |
|---|---|---|
| Separate policies or concatenated independent checks | Minimal implementation work | Repeated bindings, conflicting interface availability and duplicated findings |
| Synthetic combined TypeScript configuration | One compiler invocation | Changes module resolution, environment and source selection |
| Union of dependency graphs | Simple traversal | Creates unsupported relationships, possible destinations and cycles |
| Automatic project discovery | Less configuration | Unpredictable coverage, solution configs and unnecessary analysis |
| Named project objects and overrides | Friendly labels and extensibility | Extra namespaces and precedence rules without a present requirement |
| New Metalmark multi-project API | Potential future reuse of compiler resources | Adds coordination cost without resolving architectural semantics |
| Explicit projects with shared mapping and local evidence | One policy, retained compiler meaning and attributable results | Repeated compilation and more complex reconciliation |

Future work could explore explicit composition evidence for package cycles, snapshot consistency or compiler resource reuse. Each
requires a separate decision. None is a prerequisite for the proposed feature.

## 10. Acceptance tests and negative controls

Use controlled graph fixtures for precise evidence and failure cases, real Metalmark CLI fixtures for compiler behaviour and a pinned
Metalmark checkout for repository-scale validation. Preserve the existing single-project suites. Assertions should cover findings,
provenance, coverage, diagnostics, counts and exit codes. A passing exit code alone is insufficient.

For divergent resolution, use a shared source importing `@platform/storage` and two configurations mapping that specifier to different
files. For the cycle negative control, arrange a confirmed Orders → Payments edge only in A and Payments → Orders only in B. Check the
raw graphs independently before testing Daggerwing. As a positive control, place both edges in A and require a witness from A.
Change one factor at a time so an absent finding cannot pass merely because the fixture lacks evidence.

### Selection and compatibility

| ID | Input or change | Required observation |
|---|---|---|
| MP-01 | Omit both selection properties | Root default and existing version 1 output |
| MP-02 | Existing singular nested configuration | Existing decisions, root-relative paths and report contract |
| MP-03 | Express MP-02 as a one-item array | Equivalent architectural decisions with version 2 provenance |
| MP-04 | Supply both properties, even with matching values | Invalid specification, exit 2 |
| MP-05 | Empty array, non-string, wildcard, absolute path or traversal | Invalid specification with the relevant policy pointer |
| MP-06 | Select `./tsconfig.json` and `tsconfig.json` | Duplicate rejected at the later index |
| MP-07 | Validate valid paths absent from disk | Validation succeeds with zero analyser invocations |
| MP-08 | Reverse distinct selections | Identical canonical architectural results |

### Inventory and mapping

| ID | Input or change | Required observation |
|---|---|---|
| MP-09 | Two disjoint inventories | Combined unique count equals the sum |
| MP-10 | Same file reported relative to different configs | One file, two memberships and one owner |
| MP-11 | Two components claim a shared file | One ambiguous-ownership error |
| MP-12 | Shared unassigned file | One diagnostic at configured severity, or none when ignored |
| MP-13 | Shared file classified in two dimensions | One assignment per dimension and reconciled totals |
| MP-14 | Shared node-less source | Present and counted once |
| MP-15 | Distinct IDs collapse within one graph and another graph sees an ordinary file | Collision retained with project attribution and no unique binding |
| MP-16 | Outside-root shared dependency under broad scope | Observable target, never governed |
| MP-17 | Same relative source spelling under different project roots | Distinct architectural files |
| MP-18 | Identical node IDs denote different project-local files | No cross-project endpoint lookup |

### Dependencies

| ID | Input or change | Required observation |
|---|---|---|
| MP-19 | Identical forbidden import in two projects | One finding with both original observations |
| MP-20 | Divergent path mappings with two forbidden targets | Both destinations preserved as distinct findings |
| MP-21 | Permit one MP-20 destination | Only the offending project proves a violation |
| MP-22 | Confirm violation in A and leave the same site unresolved in B | Violated with partial coverage and B's unresolved record |
| MP-23 | Same site resolves to a package in A and a local file in B | External and component scopes evaluated independently |
| MP-24 | Different exhaustive or partial call candidates | Local candidate sets retained without confirmed candidate edges |
| MP-25 | Guessed relative target exists in another inventory | Guess stays uncertain |
| MP-26 | Type-only import of a shared contract | Import-kind filters and `TYPE_DEPENDS_ON` behave independently |
| MP-27 | Repeat a forbidden import at a second position | Distinct source occurrences retained |

### Interfaces and selectors

| ID | Input or change | Required observation |
|---|---|---|
| MP-28 | Public entry point present in one inventory only | Globally bound without spurious missing diagnostics |
| MP-29 | Frontend compiler resolves an import to the public entry | Access permitted |
| MP-30 | Redirect MP-29 to a private implementation | Violation with frontend evidence |
| MP-31 | Implemented component lacks its entry point in complete inventories | One missing-entry-point error |
| MP-32 | Failed project could supply the absent entry point | Undetermined availability |
| MP-33 | Selector matches only the frontend | No global empty-selection diagnostic |
| MP-34 | Component spans several compiler projects | One component with unique files and local membership views |

### Cycles

| ID | Input or change | Required observation |
|---|---|---|
| MP-35 | Complete confirmed cycle in A only | Violation with a reproducible A witness |
| MP-36 | Opposite directions split between A and B | No confirmed cycle |
| MP-37 | Three edges each observed by two of three projects with no common project for all three | No cycle despite pairwise overlap |
| MP-38 | Equivalent cycle in both projects | One finding with independent witnesses |
| MP-39 | Overlapping groups or equal members with different internal topology | Distinct findings preserved |
| MP-40 | Unresolved relationship could close a cycle locally | Partial coverage without a fabricated violation |
| MP-41 | Possible return could close a cycle only across contexts | No mixed-context uncertainty or violation |
| MP-42 | Selected components never coexist in any complete graph | Not applicable |

### Failures and enforcement

| ID | Input or change | Required observation |
|---|---|---|
| MP-43 | First project fails to start | Exit 4, later successful analysis retained |
| MP-44 | One project returns malformed JSON | Exit 4 with attributed invalid-output diagnostic |
| MP-45 | Returned configuration differs from request | Exit 4, graph rejected |
| MP-46 | All analyses fail | Outcomes and diagnostics without fabricated empty inventory |
| MP-47 | Valid graph contains a relevant inventory gap | Normal exit 0 and strict exit 3 absent higher-priority failures |
| MP-48 | Error-level violation and partial coverage | Violation and gap retained, exit 1 |
| MP-49 | Warning-level violation and partial coverage | Normal exit 0 and strict exit 3 |
| MP-50 | Confirmed error-level violation and another analysis failure | Findings retained, exit 4 in both modes |
| MP-51 | Solution-only configuration | Incomplete coverage and explicit guidance to select referenced configs |
| MP-52 | Explicit project contributes zero governed files | Project warning and strict coverage failure |
| MP-53 | Shared source has mapper failure in only one project | Known ownership retained and relevant contextual evidence gap preserved |

### Determinism and cost

| ID | Input or change | Required observation |
|---|---|---|
| MP-54 | Reorder project declarations in a valid policy | Stable report order and identical decisions |
| MP-55 | Shuffle nodes, edges and evidence | Stable finding identities and reproducible witnesses |
| MP-56 | Add an equivalent configuration under a distinct path | Memberships increase, unique findings remain stable |
| MP-57 | Large overlapping inventories, including a file shared by three projects | Binding counts scale with unique paths and shared-file totals reconcile |
| MP-58 | Instrument analyser requests during inspection and checking | One invocation per selected configuration per command |
| MP-59 | Invalid specification supplied to inspection or checking | Zero analyser invocations |
| MP-60 | Repeat a real checkout run with fixed inputs | Stable report, separate stderr and recorded runtime and peak memory |

### Repository-scale acceptance gate

1. Pin the Metalmark revision, CLI version, dependencies and generated input state. Record both raw CLI outcomes.
2. Independently rebase the two `sourceFiles` lists and calculate union, intersection, exclusive files and membership counts.
3. In an isolated checkout extend the existing Metalmark policy to select both projects, govern frontend sources and explicitly
   handle generated files. Preserve existing constraints and record any pre-existing violations.
4. Compare inspection with the independent counts. Check ownership and classification totals, shared declaration provenance and
   the public reporting entry point. Confirm that a shared-only project still participates.
5. Verify the frontend imports listed in Section 2 against raw evidence. Introduce a private reporting import in the isolated
   fixture and require an attributed violation. Restore the public import and require that specific finding to disappear.
6. Run the divergent-resolution and mixed-cycle controls alongside the repository test. Check every reported cycle witness against
   one original graph. Do not rely on the current checkout to supply divergence.
7. Compare runtime and peak memory with the two isolated analyses on the same inputs. Explain differences in output coverage.
   Record the number of subprocess calls and unique mapping records. Avoid a fixed wall-clock threshold based on one machine.
8. Run existing acceptance, packaging and self-conformance checks. Require stable legacy reports and investigate any regression
   before sign-off.

## 11. Proposed implementation roadmap

Each phase has an acceptance gate. The sequence describes future work and does not authorise changes to either repository.

| Phase | Deliverables | Exit criteria |
|---|---|---|
| I. Contract and fixtures | Specify selection, identity, report examples, failure precedence and the limits of cycle claims. Prepare recorded and real CLI fixtures. | Verify raw evidence independently. Demonstrate that naive concatenation fails the overlap controls and graph union fails MP-36 or MP-37. |
| II. Selection and orchestration | Extend policy grammar and editor schema, normalise inputs, request sequential analyses and retain individual outcomes. | MP-01–08, MP-43–46 and MP-58–59 pass for the analysis workflow. Existing singular behaviour is unchanged. |
| III. Shared mapping | Reconcile paths, preserve collisions, construct memberships, bind interfaces and expose plural inspection. | MP-09–18, MP-28, MP-31–34 and MP-52 pass. Independent inventory totals agree. |
| IV. Direct conformance | Build project-local indices, evaluate direct constraints, retain unresolved evidence and group equivalent violations. | MP-19–27, MP-29–30 and MP-53 pass. Divergent resolutions survive aggregation. |
| V. Cycles and enforcement | Isolate confirmed and possible projections, combine coverage and enforce status precedence. | MP-35–42 and MP-47–51 pass. Every witness can be verified in one project. |
| VI. Release review | Complete JSON and human reports, run performance comparisons, update documentation and review the Metalmark migration separately. | MP-54–60, the full matrix, repository-scale gate, existing suites and Daggerwing's own architecture checks pass. Document residual limitations. |

The decisions most important to settle before implementation are the per-project cycle guarantee, the version 2 report opt-in through
plural syntax and strict handling of an explicitly selected project with no governed files. These choices determine what a successful
check promises to developers and CI consumers.
