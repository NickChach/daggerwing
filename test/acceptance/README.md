# Acceptance tests

Run `npm run audit -- phase-i` and `npm run audit -- phase-ii` from the repository
root. Phase II requires both audits to pass. Each runs separately from Vitest,
builds in a temporary directory, prints the
required cases by whitepaper ID and exits nonzero for missing, skipped or failed
cases. Keep the independent counts in `audit.ts` in sync with intentional changes.

The tests assume the build produces `dist/cli.js`, `dist/daggerwing.schema.json`
and a named `policySchema` export from `dist/schema.js` for the structural Zod
validator. These paths are test integration choices. Section 9 defines the public CLI.
No implementation or fallback validator is supplied by the tests.

The Commerce files copy sections 1, 5.6 and 5.7. Expected mappings and selector
counts are hand-labelled in `cases.ts`. The harness instruments only a disposable
copy of the CLI installation. Its Metalmark launcher records arguments and either
runs the installed dependency or returns controlled output. I.6 checks the real
output size. The TS6053 coverage example uses controlled evidence because the
compiler can stop before emitting a graph for a missing input.

The CLI and its Node children inherit Node permissions without network access.
Writes are limited to the harness log directory. The harness also compares file
contents and modification times before and after each invocation. These checks
exercise normal Node execution and do not provide OS-level network isolation.

## I.14 and the editor

The build must generate a local Draft 2020-12 schema. I.14 imports that JSON with
Zod's `fromJSONSchema` and runs the same hand-labelled examples through both
the original structural schema and the reconstructed one. Both results must match
the expected decision. This checks the Zod round trip. An independent editor may
interpret the schema differently.

The document reader must check UTF-8 bytes, JSON syntax, duplicate decoded keys
and unpaired surrogates. These checks need the original text. Semantic validation
must resolve references, enforce unique constraint IDs and check endpoint compatibility.
Ownership, required classifications, selector matches and entry-point readiness need
the implementation inventory. The editor schema cannot establish these facts.

## Phase II conformance

`phase-ii.ts` covers II.1 through II.6. It supplies TypeScript projects and
hand-labelled decisions, source positions and cycle witnesses. The CLI runs
the installed Metalmark executable. II.2 and II.4 also replay a real graph
with its nodes, edges and evidence reversed. II.3 writes a declaration for the
Electron binding inside the disposable project so the compiler can resolve
the IPC example without installing Electron. II.6 simulates malformed output
and analyser failure.

Sections 6, 7 and 9 describe the decisions, example finding and exit codes.
The following details are provisional test conventions for the parts of
`-check` the whitepaper leaves open. See `conformance.ts` for the assertions.

- `-check [-strict]` writes JSON. A completed check adds `project`, `results`
  and `findings` to the common report fields. A check stopped before evaluation
  omits both arrays.
- Each result has `constraint`, `status`, `severity` and `coverage` (`complete`
  or `partial`). Relevant unresolved sites appear in that result's `unresolved`
  array, including the enclosing declaration ID in `from` when available.
- Results and findings are ordered by constraint ID. Direct findings follow
  the Section 7 example with one-based columns. Cycle findings have sorted
  `members`, directed `edges` ordered by component pair and a closed `witness`.
  Each edge or witness step has `from`, `to` and an `evidence` array.
- Appending `-human` prints text to stdout with each rule's ID, severity and
  outcome on one line and source locations in `file:line:column` form. The
  audit compares both renderings in the same project with the same exit code.

## Multi-project Phase I (DAG-2)

Run `npm run audit -- multi-project` from the repository root. Full CI
runs this baseline alongside the Phase I and Phase II audits. The
[contract](multi-project/contract.md) maps MP-01 through MP-94 to future
assertions. This audit checks that map and establishes the following fixtures.

- MP-10, MP-20, MP-35 and MP-36 run Metalmark on two configurations and
  verify the inventories and import resolutions before replaying each graph
  through the single-project CLI. Adding the return source to A closes a cycle.
- MP-37 checks three controlled graphs and deliberately replays their union
  as a single graph to expose the invented cycle.
- MP-47 uses a real missing reference to check partial inventory diagnostics.
  Restoring the referenced source must clear the gap and add one assigned file.
- MP-63 and MP-94 check exact selector counts under default and explicit
  single-project selection. A missing mapper supplies no observed candidate.
- MP-88 and MP-55 reverse the same two import records under both selections.
  The local rules use only the open module reason. A separate package rule
  makes both reasons relevant so the corrected audit can verify that both
  survive and that the entire report is identical across permutations.

For MP-36 and MP-37 the audit independently lists which projects supply each
edge of the expected cycle. Only a project present in every list can support
the whole cycle. Both split fixtures fail that test even though combining the
edges would close the cycle. The positive control identifies A as the sole
witness before checking the CLI's evidence.

The default audit includes DAG-3 through DAG-7. The explicit `corrected` mode
runs the same suite.

## Single-project call coverage (DAG-4)

Run `npm run audit -- multi-project dag-4` for the focused acceptance tests.
The default audit runs these same cases alongside the other fixtures.

- MP-63 and MP-94 separate missing callers from missing destinations. The
  explicit `project` cases record the single-project half of MP-84.
- The unindexed declaration cases change only whether `vendor/other.ts` is in
  `sourceFiles`. Its path limits both forbidden calls and possible cycles.
- MP-76 compares exhaustive and partial local candidate evidence. MP-91
  checks mixed selector counts with and without an eligible caller.

See the [contract](multi-project/contract.md#historical-changes) for the
expected changes to version 1 reports.

## Single-project evidence reconciliation (DAG-3)

Run `npm run audit -- multi-project dag-3` from the repository root.
This gate reuses the corrected MP-88 checks under both selection forms
and excludes the missing-mapper work tracked by DAG-4.

- MP-55 and MP-88 check conflicting import reasons and independent input
  permutations. Repeated confirmed observations must not multiply violations.
  Calls with the same start and different end positions must survive.
  Competing file node IDs for the same source must fail in either order.
- MP-89 checks that a fallback and duplicate unresolved imports produce one
  uncertain site and no confirmed dependency. A separate domain assertion
  checks that the original observations remain recoverable. The test reads
  `observations.unresolved` and `observations.fallbackEdges` on the internal
  occurrence. The version 1 JSON report still exposes a single site.
  A unique caller can fill in missing import context. Distinct callers stay separate.
- MP-90 checks exhaustive and partial call candidates, ordering of signatures,
  implementation groups and diagnostics, and rejection of conflicting groups
  for a single call in both input orders. An omitted caller and its file
  node identify the same top-level call. Distinct declaration callers can
  supply separate candidate bounds at the same position.
- MP-92 checks that all four directed edges and their evidence survive in
  one cyclic component group. Its representative path is A → B → A.

## Policy project selection (DAG-5)

Run `npm run audit -- multi-project dag-5` for the selection cases from
MP-01 through MP-08 and the no-analysis checks from MP-59. The CLI harness
records analyser calls and leaves configuration files absent during validation.
The schema checks replay the Phase I fixtures alongside the new selection forms.

MP-03 and MP-08 inspect the Policy result before analysis. The test adapter
assumes `validate(...).selection` contains `reportVersion` and an ordered
`projects` list with `project` and `pointer` fields. Adapt that helper if the
internal representation changes. DAG-6 covers analysis of the selected list.

## Project analysis collection (DAG-6)

Run `npm run audit -- multi-project dag-6` for MP-43–46, MP-51, MP-58–59
and the model part of MP-81. The disposable Metalmark executable records
starts and finishes, returns a different response for each requested config
and emits distinct stderr markers. A separate control verifies the adapter
against each response. Two real compiler fixtures check alias resolution
and solution-only diagnostics.

The `outcomes` helper assumes `run(...).analysis` holds `consistency` and an
ordered `projects` array. Each outcome carries its normalised `project`,
its own `diagnostics` and a `graph` only when usable. Adapt the helper if
the internal representation differs. The tests do not require rendered
aggregate reports, mapping or rule evaluation.

## Shared inventory and destination bindings (DAG-7)

Run `npm run audit -- multi-project dag-7` for the mapping assertions of
MP-09–18, MP-34, MP-57, MP-61–62, MP-67, MP-75 and MP-85–86. The suite
uses the real compiler overlap fixture and injects recorded graphs through
Application for controlled identity, classification and gap cases. Single-project
controls check the collision and gap fixtures before requiring shared mapping.

The `map` helper in `multi-project/bindings.ts` assumes an in-memory
`run(...).mapping` with aggregate files, summary, members, classification
totals and diagnostics. Each file lists its project memberships. The
`projects` map supplies local source records, members, gaps and a
`destination(nodeId, site)` lookup for each context. The tests expect a
confirmed file destination to carry its rebased path, membership state,
binding and relevant gap projects. Guesses and packages have no confirmed
file destination. Adapt the helper if the internal representation differs.

MP-67 checks that the clean project can still bind the target independently.
Rule verdicts, aggregate exits and version 2 rendering belong to later tickets.
