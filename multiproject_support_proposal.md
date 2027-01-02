# Native multi-project support in Daggerwing

**Architecture proposal · Draft for review · No implementation included**

## 1. Decision

Allow one `daggerwing.json` to select several TypeScript configurations in the same repository. Give each source file one architectural
identity while retaining every compiler interpretation of that file. A component can span projects, and a project can contain several
components.

Daggerwing would analyse each configuration through the existing Metalmark CLI, reconcile the source inventories, bind the policy once
and evaluate each compiler graph separately. A single report would explain which projects established each finding and which left gaps.
Each confirmed cyclic component group would have a representative witness supported entirely by one project.

The proposal retains policy version 1, the singular `project` property, the default `./tsconfig.json` and the version 1 single-project report structure.
Policies using the new `projects` property would opt into report version 2. Metalmark would remain independent of Daggerwing.

The main trade-off concerns cycle detection. Two projects may show opposing dependencies without either compiler seeing a cycle. The
proposed guarantee covers each selected compiler interpretation. A claim about cycles in a deployed system assembled from separately
compiled packages would require additional evidence about how those packages compose.

### Six invariants

1. **Architectural identity.** Resolve one ownership and classification decision per governed path. Record identity disputes explicitly
   and preserve the policy candidates even when the path cannot be bound uniquely.
2. **Evidence provenance.** Every declaration observation, occurrence, unresolved site and candidate belongs to exactly one compiler
   context. Interpret an opaque ID only within that context.
3. **Destination binding.** A confirmed file target may use the shared path's architectural binding. This supplies no compiler membership,
   declarations, outgoing edges or implementation candidates to the observing project.
4. **Cycle witnesses.** A confirmed witness or a possible cycle used to justify uncertainty must fit a single compiler context and a
   consistent assignment of owners. Never assign the same file two different owners along a path.
5. **Coverage preservation.** Shared policy facts may settle predicates. Successful compiler evidence in one project cannot fill
   another project's gaps.
6. **Reconciliation.** Grouping observations preserves their original evidence, provenance and certainty. Expanding a grouped finding
   must recover every contributing observation.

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

### Corrected single-project baseline

Preserve the accepted policy grammar, project selection and version 1 report structure for existing callers. Apply evidence
corrections to the shared evaluator before adding plural selection. A singular configuration and the equivalent one-item array
must agree on architectural decisions, coverage and exit status under the same evidence. Their report structures and the extra
project attribution may differ.

Two controlled single-project probes exposed exceptions to historical output stability. A missing destination mapping concealed
possible callables while a forbidden-call rule reported complete satisfaction. Reversing two unresolved import reasons at one site
changed both direct and cycle decisions. These probes used supplied graph records. They do not establish how often Metalmark emits
such inputs. Record the old and corrected outcomes in regression tests and release notes. A previously passing strict check may
return exit 3 when relevant evidence is missing. Keep unaffected version 1 fixtures stable and require an explanation for every
changed verdict or diagnostic. Do not select different evidence semantics based on report version.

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
| Project membership | Project, path, original source IDs, identity state and declarations by source ID | Preserve observations and disputes within one project |
| Project bindings | Local source lookup, component members, inventory gaps and a separate target-path lookup | Distinguish project participation from architectural destination binding |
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

Deduplicate repeated identical source IDs within a graph. Store one membership per project/path pair with a sorted `sourceIds` array
and an `identity` of `unique` or `collision`. Keep declarations attached to their original source IDs. Two different IDs collapsing
within one graph produce `PATH_COLLISION` with project attribution and a binding error. Ordinary overlap between projects is expected.

Separate the path's policy candidates, each membership's identity state and the aggregate binding. A collision prevents a unique
aggregate binding even if another membership is clean. Count the path once as disputed and omit it from aggregate assigned members.
For a clean local membership, use the policy candidates derived once for that path when its identity and the required predicates are
independently established. Preserve its defensible findings and local component participation. For the colliding membership, or a
target relying solely on a disputed global path, withhold identity-dependent conclusions and mark affected checks partial. A predicate
settled by the observed path alone can still be evaluated. Never select the first source ID or let project order settle a dispute.

### 4.2 Architectural binding

Resolve scope, ownership and each classification dimension once per architectural path. Count the file once in component membership
and emit each distinct mapping problem once. Preserve unassigned, ambiguous, missing and undetermined states. Ignoring an unassigned
warning does not supply an owner.

Bind public entry points against the reconciled inventory. An entry point must be governed and uniquely owned by the declared component.
A missing entry point for a known implemented component is an error when the relevant inventory is complete. An unimplemented component
may have planned entry points. If missing evidence could change either conclusion, use `undetermined`. A known wrong owner remains
invalid. Report a colliding entry point as invalid with its binding error. An absent project membership alone is no error.

Report three separate facts for each entry point. The architectural state (`bound`, `invalid`, `missing`, `planned` or `undetermined`)
describes the reconciled policy binding. Membership lists the projects whose inventories contain the file. Import evidence describes
only particular observed sites in a compiler context. An absent observation says nothing about whether an import would succeed.
A private import remains a violation even if that project's attempt to use the public path is unresolved. Preserve both observations.

For each selector side, report the distinct confirmed architectural file-node paths as `matchedFiles` and count matched and uncertain
elements separately per project. Count a local inventory file once even if it has no graph node or also appears as a file node.
Count each other local element once by opaque ID, including packages and declarations. A declaration match does not add a file-node
match. Two projects seeing the same declaration contribute two observations. Omit a global unique-declaration total. Preserve existing
source eligibility and treat guessed-only targets as uncertain. Keep a contextual uncertain observation even when another project
confirms the same path.

Report aggregate selector state as `matched` if any eligible match is confirmed, `undetermined` if none is confirmed but a candidate
or relevant gap remains, and `empty` otherwise. Track `coverage` separately. Confirmed counts under partial coverage are lower bounds.
Only `empty` justifies `EMPTY_SELECTION`. Require equivalent evidence of absence for empty-component claims. Selector matches alone
cannot establish that a rule has an eligible source for a selected relationship.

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

### 4.4 Reconcile unresolved evidence before evaluation

Within each validated graph, group records by occurrence before testing their relevance. Use the original project and source identity,
relationship and position. Include import kind and specifier for imports, and the full range and enclosing caller for calls. Preserve
enclosing declaration context on imports even when a fallback edge omits it. Join call implementation groups only by validated
project-local site identity. Do not use the sequence of records as evidence.

| Observations at one occurrence | Decision before evaluating a rule |
|---|---|
| Identical records | Count one logical occurrence. Retain the original observations and multiplicity for provenance. |
| Relative-path fallback and matching unresolved import | Keep both records under one uncertain occurrence. The guessed target stays unverified. |
| Compatible additional details | Attach the details to the observation they support. Never infer stronger resolution from repetition. |
| Materially different reasons or candidate evidence permitted by the graph contract | Keep distinct alternatives. Evaluate each against the predicate and retain uncertainty if any admissible alternative could change the decision. |
| Violation of a documented graph invariant, such as a dangling candidate ID or duplicate implementation group for one call | Reject the graph as `INVALID_OUTPUT` and follow the unavailable-project rules. |

For example, `unknown-package` excludes a local destination for that observation. A separate `unresolved-module` record at the
same site leaves a local destination possible. Neither input order may erase the latter possibility. For cycles, preserve alternative
choices at each site and require a feasible witness without treating mutually exclusive outcomes as simultaneous edges. Never promote
a candidate set to exhaustive by combining partial sets. Apply presentation sorting only after the semantic decision. Section 5
groups equivalent findings across contexts after evaluation.

## 5. Conformance

### Confirmed destinations and project membership

Resolve the source and the edge in their originating graph. Prefer a valid local binding for a confirmed file target. When no
local membership exists, look up the exact rebased path in the reconciled inventory. Distinguish membership from certainty about
the owner of a governed file.

| Destination membership | Evidence | Consequence |
|---|---|---|
| Governed | Valid inventory membership in at least one context and a path inside scope | Apply the established ownership and classifications. Preserve relevant binding disputes under Section 4.1. |
| Outside governance | Outside the root, excluded by scope, or absent from every inventory with no gap that could supply this path | Keep the observed path available to path predicates. No component binding follows. |
| Undetermined | In scope, absent from observed inventories and potentially supplied by an exact missing path or unbounded inventory gap | Evaluate whether membership could change the predicate. Report relevant uncertainty without assigning an owner. |

Keep a path-indexed view of bounded inventory gaps across all selected projects, with the project responsible for each gap.
A missing declaration or outgoing-edge region in an inventoried file does not erase its membership. For a confirmed target with
undetermined membership, compare the outside-governance outcome with the policy possibilities if the file were inventoried. Use
component and classification patterns to exclude impossible outcomes only. A matching glob alone cannot confirm membership or
a violation. If all possibilities agree, retain that decision. Otherwise mark the originating rule partial and attribute the missing
binding to the contributing project. Evaluate independent path-only violations even when membership is unknown.

Suppose A confirms an import to `backend/internal.ts` and B reports that exact path missing. A Frontend-to-Backend prohibition
can be indeterminate even though the missing file cannot match its source selector. Change B's only gap to `backend/unrelated.ts`
and the uncertainty about this target disappears. B's inventory warning may still block strict mode independently. For a cycle,
a potential destination binding matters only if it could contribute to a local return path or a separate relevant local gap prevents
ruling one out. Only a gap in A can supply a missing A implementation. B's gap cannot create a return edge in A.

For example, A can resolve `frontend/page.ts` → `backend/internal.ts` while only B inventories the destination. If B establishes
uncontested backend ownership, A's import can violate the boundary. The import belongs to A. Do not add a backend source, eligible
caller or implemented component to A. The confirmed target can label the destination of A's component edge, but only evidence
originating in A can supply a return edge. Do not apply this lookup to guesses, inferred package-to-workspace links or an assumed
declaration-to-implementation correspondence. A confirmed declaration file may be governed in its own right.

### Direct constraints

Evaluate `forbid`, `allow-only` and `access-through` for every eligible occurrence in each project. Ownership determines the component
boundary. Compiler membership identifies the context establishing the occurrence. Preserve existing source eligibility, selector logic,
scopes, relationship defaults and import-kind filters, including explicit selection of `TESTS` and `IPC`.

For example, the visualiser may import the public `src/reporting.ts` file under the example policy. An import of an internal reporting
file violates `access-through`. A potentially relevant unresolved import leaves uncertainty. A globally bound entry point does not
guarantee that every compiler can resolve it. A package node or emitted declaration does not by itself identify a workspace
implementation.

### Cycles

For each project build the confirmed component graph from that project's eligible occurrences. Run strongly connected component
analysis on that graph. Use only locally inventoried implementations for the count of active selected components. Keep the possible
projection separate. Apply these steps in order.

1. Report one finding per non-trivial strongly connected component (SCC) for each constraint and project. A non-trivial SCC
   contains at least two distinct components mutually reachable through confirmed edges. Retain every internal directed edge and
   its evidence, including edges outside the representative witness. Choose one deterministic closed path within the group using
   the existing witness ordering. Start at the smallest component ID, choose the shortest return path, break ties by the sequence
   of component IDs and use the first canonically sorted local observation for each step. Do not enumerate elementary cycles or count a same-component dependency as a cycle.
2. Evaluate unresolved sites, disputed bindings and missing facts before testing applicability. For an unassigned file, keep a distinct
   file identity and test whether a consistent assignment can close a local cycle. Ignoring the ownership warning changes no evidence.
   Ambiguous or colliding bindings can create a relevant binding gap. Never project all their candidate owners as simultaneous edges.
3. Mark coverage partial for a feasible uncertain return path or a relevant gap that prevents ruling one out. An unbounded gap can
   justify uncertainty without a concrete path. Do not present such a gap as an observed cycle.
4. Return `violated` for a confirmed cycle, retaining partial coverage independently. Otherwise return `indeterminate` for relevant
   uncertainty. Only with complete coverage return `not-applicable` for fewer than two active selected components or `satisfied` for
   two or more.

For example, A → unassigned file → A can become a two-component cycle if the file belongs to B. With no other B implementation,
an early applicability check would incorrectly discard this uncertainty. Removing the return edge and all other gaps makes the rule
inapplicable. Apply the same uncertainty-before-applicability order to direct rules.

| Project A | Project B | Architectural conclusion |
|---|---|---|
| Orders → Payments | Payments → Orders | Neither project proves a cycle |
| Orders → Payments → Orders | No cycle | Confirmed violation in A |
| Same confirmed cycle | Same confirmed cycle | One equivalent finding with two independent witnesses |
| Orders → Payments and a possible return | No cycle | Partial if the possible return could close the cycle in A |
| Orders → Payments | Possible Payments → Orders alone | No cycle or coverage gap inferred solely from combining the two |
| Complete cycle | Analysis failed | Retain A's violation and return an operational error |

In the fifth case the fixture must exclude any other possible return within B. A genuine local gap still matters.
Components existing exclusively in different complete inventories cannot make the rule applicable together.

A shared component name or source file is insufficient evidence that graphs compose. Even a traversal that checks adjacent pairs of
edges for a common project can fail if no single project supports the whole witness. Require one context for every edge of a witness.
Every version 2 `acyclic` result carries `evaluationScope: "per-project"`. Complete coverage means the selected compiler contexts
were evaluated within that guarantee. Mutually dependent deployed packages and mutually exclusive browser/server implementations
can give the same split observations. The analysis cannot distinguish them. Defer composed package cycles until there is independent
evidence of composition. A complete passing human report should say “No component cycles were found within any of the three analysed
compiler projects” for three applicable projects. Report inapplicable and unavailable contexts separately.

### Reconciliation of findings

Evaluate each observation before grouping. Use the following architectural keys. A direct occurrence includes the rebased evidence
path, start position, end position when available, relationship kind and source endpoint. Preserve distinct source positions and
constraint IDs. When identity is uncertain, keep observations separate and explain the missing equivalence evidence.

| Category | Grouping key |
|---|---|
| Mapping issue | Diagnostic code, architectural path and applicable dimension, value or interface. Retain all contributing disputes. |
| File import | Constraint, occurrence, import kind, specifier and confirmed architectural target path |
| Package import | Constraint, occurrence, import kind, specifier and policy-visible package name |
| Declaration relationship | Constraint, occurrence and demonstrably equivalent source and destination declarations |
| Cyclic SCC | Constraint, sorted member set and complete set of directed internal component pairs, independent of witness choice |
| Unresolved occurrence | Project, source identity, site or range, relationship and unresolved details, including candidate evidence |

Use architectural paths for file endpoints. For declarations require an unambiguous match on path, kind, name and declaration
coordinates within each context. Keep overloads, mapped or synthetic elements separate when coordinates are missing or ambiguous.
For other endpoints without a reliable shared identity, keep the project and opaque ID. A package-name match says nothing about
versions or physical installations.

For the same confirmed file import, different confirmed resolution methods are observation details. Keep guesses and unresolved
records separate from confirmations. Within a project count a fallback import and its corresponding unresolved record once, retaining
both sources of evidence. A grouped cycle may include different relationship kinds for the same topology. Keep every project's own
edges, kinds and witness. Different topologies remain distinct even with identical members. Never synthesise a witness from the group.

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

### Which missing facts affect a rule?

Keep ordinary compiler diagnostics separate from evidence limitations. Attribute gaps such as `TS6053` and `SOLUTION_CONFIG` to
their project. Record the missing fact, known path or unbounded extent, affected predicate and reason. Use known facts to rule
out irrelevant gaps. Apply this analysis independently in each compiler context.

| Missing fact | Relevance test |
|---|---|
| Destination membership | Could an inventory gap in any selected project supply this exact confirmed target and change its architectural binding? |
| Inventory or eligible origin | Could an unobserved file or declaration satisfy the source selector and originate a selected relationship? |
| Outgoing evidence | Could the affected origin contribute an occurrence the rule would reject, or an edge in a local cycle? |
| Destination declarations | Could a missing declaration be a relevant target of an open site or change a target selector? |
| Resolution | Could a destination consistent with import form, call evidence and known scope change the decision? |
| Ownership or classification | Could a consistent binding change eligibility, a boundary predicate or a local return path? |

Parser and mapper failures can hide both outgoing edges and destination declarations. For an unresolved dynamic call from Frontend,
a rule forbidding calls to Backend may be partial even if every Frontend file was analysed. If a Backend mapper failed, an empty
observed callable list cannot exclude a hidden Backend callable. Test plausible declaration kinds against the known file, ownership
and selector facts. Apply the same reasoning to possible cycle destinations. Never invent a confirmed call or borrow candidates from
another configuration. If an exhaustive local candidate set excludes Backend, or the rule selects only imports and the affected
file cannot originate a relevant import, this call adds no gap. A destination gap alone does not imply a call site exists.

### Selector coverage and strict mode

Separate completeness of the selector counts from architectural mapping and rule coverage. Report an uncertain observation or a
potentially missing match even when confirmed matches exist. Mark selection coverage partial if the gap can change the count.
Suppress `EMPTY_SELECTION` when absence is unproven. In version 1 use the existing uncertainty counts for observed candidates
and retain the analyser diagnostic for missing regions. Never invent an element to increment a count.

The proposed default treats selector counts as descriptive. A count-only gap does not set a blocking mapping flag. Check the
underlying evidence independently for effects on scope, ownership requirements, classifications, interfaces and rule decisions.
An empty or uncertain source selection cannot short-circuit that assessment.

| Isolated condition, with no error or other gap | `-inspect -strict` | `-check -strict` |
|---|---|---|
| Inventory gap prevents reliable mapping, or ownership is needed to decide a required classification | Exit 3 | Exit 3 |
| Complete selector has zero matches | Exit 0, informational | Exit 0 if complete. Apply the rule's own eligibility and predicates. |
| Confirmed and uncertain target matches, with provably no eligible source | Exit 0, partial selector count | Exit 0, rule not applicable |
| Missing declaration evidence affects counts alone | Exit 0, partial selector count | Exit 0, complete rule decision |
| Missing declarations could hide an eligible caller or a forbidden target of an open call | Exit 0 if mapping is complete | Exit 3 for partial rule coverage |
| Unresolved dependency could change a rule without affecting mapping | Exit 0 | Exit 3 |

In particular, a missing Backend mapper can leave the destination function selector undetermined while the Backend file's ownership
is known. Strict inspection reports the uncertainty. Strict checking blocks if a Frontend call could reach an unseen Backend function.
An independently blocking mapping gap still takes precedence over an unaffected rule's complete coverage.

### Unavailable projects

1. Continue all requested analyses after a failed invocation, malformed JSON, mismatched configuration or invalid graph reference.
   Record the failed project, diagnostic and operational error. Discard its unusable graph.
2. Mark its inventory unbounded. Configuration directories, project names, apparent package boundaries and successful memberships
   cannot prove exclusion. Treat every evidence-dependent constraint as affected unless policy semantics alone prove the missing
   context cannot change it. For example, an `acyclic` rule explicitly selecting one component cannot form a cross-component cycle.
3. In version 2 give each project evaluation `availability: "available"` or `availability: "unavailable"`. An unavailable evaluation
   has no observed rule status. Record `affectsCoverage` and a reason, including the proof for any exemption. Mark affected aggregate
   rules partial even when every available project reports complete coverage. Preserve confirmed violations and apply the precedence
   above. A rule provably inapplicable by construction remains so.
4. Retain the successful inventory, label totals partial and withhold absence claims that unavailable evidence could change.
   If all analyses fail, emit project outcomes and diagnostics without a mapping, findings or conformance verdicts. In every case
   with a failed analysis return `operational-error`, exit 4, including when a confirmed violation survives.

For example, the failure of `browser/tsconfig.json` can affect a rule selecting `server/**`. The browser compiler may also load server
sources. A successful server check alone cannot establish complete coverage.

### Empty selections of governed files

Preserve `EMPTY_SCOPE` when the combined inventory establishes zero governed files. In plural mode also emit `EMPTY_PROJECT_SCOPE`
for each complete project inventory containing zero governed files. Explain that the selected configuration contributed no governed
sources and identify the scope exclusions where known. This is an ineffective selection warning that blocks strict mode independently
of evidence coverage. It does not turn complete rule evidence partial. A project containing only shared governed files participates
fully. An intentional exclusion of every file still triggers the warning.

If missing inventory could supply a governed file, report uncertain coverage or unavailable analysis instead of claiming confirmed
emptiness. Apply that test separately to each project and the aggregate. A valid graph with incomplete evidence remains available.

### Exit precedence

After invocation and policy validation, operational errors take precedence over confirmed failures, which take precedence over strict
coverage failures. Preserve all available evidence in every case.

| Outcome | Normal exit | Strict exit |
|---|---:|---:|
| Missing or invalid policy | 2 | 2 |
| Operational failure, including one unusable requested analysis | 4 | 4 |
| Binding error or error-level violation | 1 | 1 |
| Mapping gap, partial rule coverage during checking, or ineffective project selection without a higher-priority outcome | 0 | 3 |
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
  "consistency": { "input": "live", "commonSnapshot": "unverified" },
  "projects": [
    { "project": "tsconfig.json", "status": "success", "sourceFiles": 149 },
    { "project": "visualiser/tsconfig.json", "status": "success", "sourceFiles": 179 }
  ],
  "summary": { "coverage": "complete", "sourceFiles": 195, "sourceMemberships": 328, "sharedFiles": 133 },
  "files": [
    {
      "file": "src/reporting.ts",
      "scope": "governed",
      "ownership": { "state": "assigned", "candidates": ["reporting"] },
      "projects": [
        { "project": "tsconfig.json", "identity": "unique", "sourceIds": ["src/reporting.ts"] },
        { "project": "visualiser/tsconfig.json", "identity": "unique", "sourceIds": ["../src/reporting.ts"] }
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
    { "project": "tsconfig.json", "availability": "available", "status": "not-applicable", "coverage": "complete" },
    { "project": "visualiser/tsconfig.json", "availability": "available", "status": "violated", "coverage": "partial" }
  ]
}
```

This example assumes a confirmed private import and a separate relevant unresolved site in the visualiser. Include both in the full
report. Retain the top-level analysis outcomes, one result per constraint, grouped findings, contextual unresolved evidence and
diagnostics. Distinguish an unavailable analysis from an observed inapplicable rule. Keep original analyser records in `origin`.
Attribute architectural diagnostics to the path or interface and contextual diagnostics to the contributing project. A grouped
diagnostic must retain all original records.

If the browser project fails while the server passes, a rule selecting server sources could instead yield this fragment.

```json
{
  "constraint": "server-boundaries",
  "status": "indeterminate",
  "coverage": "partial",
  "projects": [
    {
      "project": "browser/tsconfig.json",
      "availability": "unavailable",
      "affectsCoverage": true,
      "reason": "The missing inventory could include server sources."
    },
    {
      "project": "server/tsconfig.json",
      "availability": "available",
      "status": "satisfied",
      "coverage": "complete"
    }
  ]
}
```

The enclosing command still reports `operational-error`. Sort observation arrays by project, site, relationship and endpoint with
canonical evidence as the final tie-breaker. Keep timing and memory measurements outside canonical JSON. For unchanged input,
compare semantic content and array order. Authored JSON pointers may change when their source arrays are reordered.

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
invocations cannot guarantee an atomic snapshot. In version 2 inspection and check reports include
`consistency: { "input": "live", "commonSnapshot": "unverified" }` when analysing live projects. State the same limitation in human
output. A shared path and matching coordinates do not prove equal content across runs. Keep incompatible observations separate and
retain original evidence. The marker alone does not indicate detected drift or block strict mode. A verified common snapshot would
require independent evidence. Defer hashing and snapshot coordination.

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
| MP-02 | Existing singular nested configuration | Corrected single-project baseline, root-relative paths and version 1 contract |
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
| MP-36 | Opposite directions split between complete A and B, both components active in each | Satisfied, complete, no mixed witness or gap, explicit per-project scope |
| MP-37 | Three edges each observed by two of three projects with no common project for all three | Satisfied and complete in each graph despite pairwise overlap, no aggregate witness |
| MP-38 | Equivalent cycle in both projects | One finding with independent witnesses |
| MP-39 | Overlapping groups or equal members with different internal topology | Distinct findings preserved |
| MP-40 | Unresolved relationship can close a local cycle under one consistent assignment | Partial without violation. Remove the return path or require conflicting owners for the same file and the cycle gap disappears |
| MP-41 | Possible return could close a cycle only across contexts | No mixed-context uncertainty or violation |
| MP-42 | Selected components never coexist in any complete graph | Not applicable |

### Failures and enforcement

| ID | Input or change | Required observation |
|---|---|---|
| MP-43 | First project fails, later project passes an evidence-dependent rule | Exit 4, both outcomes retained, unavailable evaluation without rule status, partial indeterminate aggregate, no unsupported absence claims |
| MP-44 | One project returns malformed JSON | Exit 4 with attributed invalid-output diagnostic |
| MP-45 | Returned configuration differs from request | Exit 4, graph rejected |
| MP-46 | All analyses fail | Outcomes and diagnostics without fabricated empty inventory |
| MP-47 | Valid graph contains a relevant inventory gap | Normal exit 0 and strict exit 3 absent higher-priority failures |
| MP-48 | Error-level violation and partial coverage | Violation and gap retained, exit 1 |
| MP-49 | Warning-level violation and partial coverage | Normal exit 0 and strict exit 3 |
| MP-50 | Confirmed error-level violation and another analysis failure | Both outcomes, violation and partial coverage retained, no spurious empty diagnostics, exit 4 in both modes |
| MP-51 | Solution-only configuration | Incomplete coverage and explicit guidance to select referenced configs |
| MP-52 | Complete project contributes zero governed files alongside an active project | `EMPTY_PROJECT_SCOPE`, normal 0 and strict 3 without other failures, no fabricated evidence gap |
| MP-53 | Shared source has mapper failure in only one project | Preserve ownership. Test hidden outgoing dependencies and hidden possible destinations separately. Only the affected context loses relevant coverage |

### Determinism and cost

| ID | Input or change | Required observation |
|---|---|---|
| MP-54 | Reorder project declarations in a valid policy | Stable report order and identical decisions |
| MP-55 | Independently permute nodes, edges, evidence, duplicate observations, unresolved records, implementation groups, candidate arrays and diagnostics | Identical statuses, coverage, exits, finding keys, canonical evidence and representative witnesses. Include MP-88’s conflicting reasons |
| MP-56 | Add an equivalent configuration under a distinct path | Stable aggregate decisions, coverage and finding keys, increased memberships and provenance |
| MP-57 | Large overlapping inventories, including a file shared by three projects | Binding counts scale with unique paths and shared-file totals reconcile |
| MP-58 | Instrument analyser requests during inspection and checking | One invocation per selected configuration per command |
| MP-59 | Invalid specification supplied to inspection or checking | Zero analyser invocations |
| MP-60 | Repeat a real checkout run with fixed inputs | Identical canonical counts, order, findings, witnesses, coverage and diagnostics. Keep stderr, elapsed time and peak memory separate |

### Cross-project controls

| ID | Input or change | Required observation |
|---|---|---|
| MP-61 | A confirms a private file import to a path inventoried only by B | Enforce the forbidden boundary and public interface in A. No membership, implementation or return edge added to A |
| MP-62 | Replace MP-61’s confirmed target with a relative-path guess | No confirmed violation from overlap. Preserve relevant uncertainty once |
| MP-63 | Frontend dynamic call and failed Backend mapper hiding possible callable declarations | Strict check exits 3 with partial forbidden-call coverage. Restore complete mapping with no callable for satisfaction, then expose a possible forbidden callable to restore uncertainty. Strict inspection alone exits 0 with known ownership and no independent mapping gap |
| MP-64 | Analyse the same Backend file successfully in another configuration | MP-63 remains partial in the first context. No imported candidate or confirmed call |
| MP-65 | A and an unassigned file import each other, B has no assigned implementation, unassigned warnings ignored | Possible assignment to B yields indeterminate before applicability |
| MP-66 | Remove the return edge in MP-65 with no other uncertainty | Complete and not applicable, no cycle gap |
| MP-67 | Collision in A and independently provable forbidden import in B using the clean membership | Exit 1, all A source IDs retained, one disputed path, B finding preserved. No dependence on ordering |
| MP-68 | Identical cycle topology using different relationship kinds in two graphs | One group, two independently reproducible witnesses with original kinds |
| MP-69 | Same package import site resolves to the same package name through separate installations | One policy-level finding with two observations. No installation identity claim |
| MP-70 | Same site confirms a violation in A and gives a relevant guessed target in B | One confirmed finding, one B uncertainty, violated with partial coverage |
| MP-71 | Browser analysis fails for a rule selecting server paths | Unbounded gap despite directory names. A cycle rule selecting only one component retains its policy-only exemption |
| MP-72 | Compare complete excluded inventory, incomplete inventory with no observed files and failed analysis | Distinguish ineffective selection, uncertain coverage and operational failure. No false empty claims |
| MP-73 | Same declaration has different project-relative IDs but uniquely matching coordinates | Two selector observations, one equivalent architectural finding and both original IDs |
| MP-74 | Different declarations share a name and file | Distinct coordinates remain separate. Remove coordinates or introduce ambiguity and require conservative separation |
| MP-75 | Package or emitted declaration corresponds to a workspace implementation | No inferred source dependency or return path. Check a governed declaration file on its own merits |
| MP-76 | Destination gap outside all applicable predicates, or exhaustive local candidates exclude the affected target | No unrelated rule indeterminacy. Removing the exhaustive bound restores relevant uncertainty |
| MP-77 | Opposing confirmed edges split across projects with identical file memberships | Complete per-project acyclicity without composition. Add both directions to A to require a violation |
| MP-78 | Only one selected component implemented locally and another implemented exclusively elsewhere | No borrowed applicability or mixed cycle. Check separately with a confirmed destination-only edge |

### Reporting and consistency controls

| ID | Input or change | Required observation |
|---|---|---|
| MP-79 | Public file present only in A. B has an unresolved public import and a confirmed private import | Global binding, separate membership, private violation and relevant B uncertainty. Removing both imports makes no importability claim |
| MP-80 | Shared declaration matches in two projects, third inventory unavailable | Two confirmed declaration observations, zero file-node matches for a declaration-only selector, matched with partial coverage and lower bounds |
| MP-81 | Live runs of unchanged inputs and controlled differing observations at the same path | Both report unverified common snapshot in JSON and human output. Preserve conflicting evidence without claiming detected drift |
| MP-82 | Same confirmed import with different confirmed resolution methods | One finding, both resolution records. Expand grouped observations and compare with ungrouped evidence |
| MP-83 | Failed project can supply an absent interface, component or selector match | No definitive absence diagnostics. Restore a complete empty inventory to exercise the applicable absence rules |

### Correctness and compatibility controls

Run the single-project controls against the corrected baseline first. Repeat them with equivalent one-item plural selection once that
workflow exists. Compare rule decisions, contextual evidence, diagnostics and command outcomes separately from report shape. For
bounded gaps assert both rule coverage and mapping diagnostics. An independent mapping warning may block strict mode in both runs.

| ID | Input or change | Required observation |
|---|---|---|
| MP-84 | Run MP-63 under `project` and equivalent one-item `projects` | Same corrected indeterminate verdict, partial coverage and strict exit 3. Restoring complete evidence with no callable clears both |
| MP-85 | A confirms an import to `backend/internal.ts` absent from both inventories. B's bounded missing path is exactly that file | A's cross-component prohibition is indeterminate with B's binding gap identified. No inferred owner or confirmed violation |
| MP-86 | Change only B's gap in MP-85 to `backend/unrelated.ts`. B cannot originate a selected dependency | A's destination gap disappears, the rule is satisfied with complete coverage and the independent inventory warning remains |
| MP-87 | A confirms Frontend → Backend with the Backend implementation missing locally. The bounded gap could supply a return edge | Partial local cycle coverage without a witness. Move the only gap to B, with no B frontend and no other possible local return. Neither context borrows a return edge |
| MP-88 | A imports an unresolved specifier with both `unknown-package` and `unresolved-module` at one site. B → A is confirmed in the same graph. Reverse the records | Both orders yield partial indeterminate A-to-B prohibition and cycle check, strict exit 3. Remove `unresolved-module` and require complete satisfaction of both |
| MP-89 | Repeat identical unresolved import records with a matching fallback edge | One logical occurrence with both evidence forms and duplicate provenance. No additional finding or confirmed destination |
| MP-90 | Shuffle unresolved calls, candidate groups, candidate lists and diagnostics | Identical canonical output and decisions. A duplicate group for the same call key remains invalid in either order |
| MP-91 | Confirmed and uncertain target matches, complete mapping, no eligible rule source | Partial selector count, no empty-target diagnostic, complete inapplicable rule, both strict commands exit 0. Add an eligible open call that can reach a hidden forbidden target and require only strict checking to block |
| MP-92 | One project has A → B, B → A, B → C and C → A | One SCC finding for A, B, C with all four edges and representative A → B → A. Shuffling edges preserves that witness |
| MP-93 | Supply equivalent SCC evaluations with distinct valid local witnesses directly to reconciliation | One finding, both original witnesses preserved. Changing an internal directed pair while retaining strong connectivity splits the groups |
| MP-94 | Run default and singular policies through corrected coverage and conflicting-record fixtures | Preserve version 1 fields and structure, document changed diagnostics and verdicts, and keep unaffected legacy fixtures stable |

In MP-87 the selected components are Frontend and Backend. In MP-88 and MP-92 letters denote components within one compiler
context. MP-93 isolates reconciliation from deterministic witness generation. Identical topologies normally select the same component
sequence, though the evidence supporting each step may differ.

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
8. Run existing acceptance, packaging and self-conformance checks. Compare version 1 results with the corrected baseline. Investigate
   every unexplained change and verify the release notes identify the intentional coverage corrections.

## 11. Proposed implementation roadmap

Each phase owns only assertions it can exercise. Later phases rerun earlier controls through the public commands. A case cited for
a partial assertion remains open until its full expected outcome passes. This roadmap describes future work in Daggerwing.

### Phase I — Contract and independent fixtures

Freeze both report contracts, the six invariants, the strict-mode matrix and expected changes to historical results. Capture existing
single-project behaviour before changing it. Prepare raw graphs and independent expectations for the positive and negative controls.

**Gate.** Verify fixture preconditions and reproduce the old MP-63 and MP-88 counterexamples. Demonstrate why concatenation fails
the shared-file count and graph union fails MP-36–37. No feature or public plural report is required here.

### Phase II — Corrected single-project baseline

Correct same-site evidence reconciliation and coverage for missing origins, destinations and selectors in the current evaluator.
Exercise the existing single-project workflow before adding plural selection. Preserve the version 1 output structure.

**Gate.** Pass the single-project controls in MP-55, MP-63, MP-76, MP-88–92 and MP-94. Record the singular half of MP-84. Verify
the unaffected version 1 fixtures, including default and nested selection. Document each intentional difference from Phase I.

### Phase III — Selection and analysis orchestration

Extend the policy grammar and editor schema, normalise configuration paths, request each analysis once and retain independent
outcomes. Attach the live-input consistency marker to the operation model.

**Gate.** Check selection and invocation assertions from MP-01–08 and MP-58–59. For MP-43–46 verify failure attribution,
continuation, graph rejection and retained outcomes only. For MP-81 check the model marker. Aggregate rule verdicts and rendered
reports are outside this gate.

### Phase IV — Architectural mapping and inspection

Reconcile inventories, index bounded gaps, preserve local identity disputes, bind interfaces and build local lookup tables. Expose
version 2 inspection with count coverage and separate mapping diagnostics.

**Gate.** Verify MP-09–18, MP-28, MP-31–34, MP-52, MP-72, MP-80 and MP-83 at inspection level. Check the selector and membership
assertions of MP-67, MP-73, MP-79 and MP-91. Confirm the three destination membership states using MP-61–62 and MP-85–86
without requiring conformance output.

### Phase V — Direct conformance and grouping

Evaluate project-local occurrences using shared destination bindings and contextual gaps. Group equivalent observations, retaining
original evidence. Verify decisions in memory before requiring aggregate command outcomes.

**Gate.** Check direct evaluation and grouping assertions in MP-19–27, MP-29–30, MP-53, MP-61–64, MP-67, MP-69–70, MP-73–76,
MP-79, MP-82 and MP-84–91. Verify that only the matching bounded gap changes the MP-85–86 destination decision.

### Phase VI — Cycles, aggregate coverage and enforcement

Construct project-local confirmed and possible projections, reconcile SCCs, combine project results and apply exit precedence.
Verify aggregate outcomes including unavailable evaluations and strict-mode exceptions.

**Gate.** Exercise the decision and exit assertions of MP-35–53, MP-65–68, MP-71–72, MP-77–78 and MP-84–94. Complete MP-43's
unavailable evaluation and aggregate coverage assertions. Independently validate each witness against its originating graph.

### Phase VII — Public reports and release review

Complete version 2 check JSON and human rendering, including both MP-81 consistency displays. Run the compatibility, determinism,
performance, packaging and repository-scale checks. Update user documentation and review any Metalmark policy migration separately.

**Gate.** Require every applicable assertion in MP-01 through MP-94, including full public command checks and independent domain
controls. Run the existing suites, Daggerwing self-conformance and the repository-scale gate. Publish the scope of the per-project
cycle guarantee and the corrected single-project behaviour alongside the new selection syntax.
