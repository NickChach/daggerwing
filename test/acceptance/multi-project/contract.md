# Multi-project acceptance contract

DAG-2 freezes the Phase I expectations from [the proposal](https://github.com/NickChach/daggerwing/blob/8b328d6f69f387960cba7e87f48b321c03c377b3/multiproject_support_proposal.md).
The assertion map covers all phases. Only the fixture checks and historical regressions listed in the [audit instructions](../README.md) run in Phase I.

## Six invariants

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

## Command outcomes

| Isolated condition, with no error or other gap | `-inspect -strict` | `-check -strict` |
|---|---|---|
| Inventory gap prevents reliable mapping, or ownership is needed to decide a required classification | Exit 3 | Exit 3 |
| Complete selector has zero matches | Exit 0, informational | Exit 0 if complete. Apply the rule's own eligibility and predicates. |
| Confirmed and uncertain target matches, with provably no eligible source | Exit 0, partial selector count | Exit 0, rule not applicable |
| Missing declaration evidence affects counts alone | Exit 0, partial selector count | Exit 0, complete rule decision |
| Missing declarations could hide an eligible caller or a forbidden target of an open call | Exit 0 if mapping is complete | Exit 3 for partial rule coverage |
| Unresolved dependency could change a rule without affecting mapping | Exit 0 | Exit 3 |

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

## JSON reports

Policy version stays at 1. Omitted selection defaults to `./tsconfig.json`. Both default and explicit `project` use report version 1.
The existing validation and pre-analysis error envelopes remain available before selection is known.
A completed version 1 inspection or check has exactly the common fields and command fields below.

| Scope | Fields |
|---|---|
| Common | `command`, `reportVersion`, `status`, `specification` (path and version), `project` (normalised path), `diagnostics` |
| Inspect | `summary`, `files`, `components`, `classifications`, `interfaces`, `selections` |
| Check | `results` (constraint, severity, status, coverage and unresolved sites), `findings` |

The existing harness checks version 1 inspection fields. The regression probes also check the version 1 check envelope.
Even a one-item `projects` array requires report version 2. Compare its decisions, diagnostic meaning, coverage and exits with the equivalent singular run.
Only plural reports replace `project` with `projects` and add consistency and contextual evidence.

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

## Historical changes

| Input | Historical strict check | Corrected strict check |
|---|---|---|
| MP-63 with missing Backend mapping | 0, satisfied and complete, spurious `EMPTY_SELECTION` | 3, indeterminate and partial, retain the call and mapper diagnostic, suppress `EMPTY_SELECTION` |
| MP-63 with complete empty Backend | 0, satisfied and complete | Unchanged |
| MP-63 with a possible callable | 3, indeterminate and partial | Unchanged |
| MP-63 missing caller mapping or missing target mapping without a call | Spurious `EMPTY_SELECTION` | Suppress the unsupported diagnostic. Keep exit 3 for a potentially hidden caller and exit 0 for a destination gap alone |
| Unindexed declaration in `vendor/other.ts` outside the inventory, matching file rule | 0, satisfied and complete | 3, indeterminate and partial, retain the exact site as when inventoried. Neither case proves an empty target |
| Same absent declaration, unrelated Backend target or Backend return path | 3, indeterminate and partial | 0, satisfied and complete. The known path excludes Backend without assigning an owner |
| MP-63 missing Backend mapping with a return import | 3, partial cycle coverage without the call site | Retain the possible closing call without reporting a confirmed cycle |
| MP-76 partial candidates or MP-91 mixed counts with an open call and missing Backend mapping | 0, satisfied and complete | 3, indeterminate and partial. Exhaustive exclusion or no eligible source still exits 0 |
| MP-88 with package reason first | 3, both rules indeterminate and partial | Same verdicts, retain the distinct alternatives |
| MP-88 with module reason first | 0, both rules satisfied and complete | 3, same evidence and decisions as the opposite order |
| MP-88 with only the package reason | 0, both rules satisfied and complete | Unchanged |
| MP-88 with an external package prohibition, both input orders | 3, partial, only the last reason survives | 3, partial, both original observations retained in the same order across runs |
| MP-55 repeated confirmed edge or evidence at the same site | 1, duplicate violations and cycle evidence | 1, one violation per distinct position and one copy of each site on the component edge |
| MP-89 repeated unresolved imports and a matching fallback | 3, one site with the underlying copies discarded | 3, one reported site with all copies and the fallback retained internally |
| MP-90 reordered signature candidates | 3, candidate order follows input | 3, candidate order follows source location with signature details breaking ties |

Strict inspection of MP-63 remains successful with both owners known. The source matches once. The target matches once only in the callable control.
Both selectors have zero observed uncertain candidates in all three states. Missing declarations alone cannot prove an empty selector.
Neither counterexample establishes a violation. Preserve every unaffected version 1 fixture.

## Assertion map

Domain tests supply controlled records directly to the evaluator or reconciler. Integration tests check compiler evidence, adapter behaviour or workflow boundaries.
CLI tests check public JSON, human output, invocation and exit status. Each row identifies the primary assertion level.

| ID | Level | Fixture | Required assertion |
|---|---|---|---|
| MP-01 | CLI | Omit both selection properties | Root default and existing version 1 output |
| MP-02 | CLI | Existing singular nested configuration | Corrected single-project baseline, root-relative paths and version 1 contract |
| MP-03 | CLI | Express MP-02 as a one-item array | Equivalent architectural decisions with version 2 provenance |
| MP-04 | CLI | Supply both properties, even with matching values | Invalid specification, exit 2 |
| MP-05 | CLI | Empty array, non-string, wildcard, absolute path or traversal | Invalid specification with the relevant policy pointer |
| MP-06 | CLI | Select `./tsconfig.json` and `tsconfig.json` | Duplicate rejected at the later index |
| MP-07 | CLI | Validate valid paths absent from disk | Validation succeeds with zero analyser invocations |
| MP-08 | CLI | Reverse distinct selections | Identical canonical architectural results |
| MP-09 | Integration | Two disjoint inventories | Combined unique count equals the sum |
| MP-10 | Integration | Same file reported relative to different configs | One file, two memberships and one owner |
| MP-11 | Domain | Two components claim a shared file | One ambiguous-ownership error |
| MP-12 | Domain | Shared unassigned file | One diagnostic at configured severity, or none when ignored |
| MP-13 | Domain | Shared file classified in two dimensions | One assignment per dimension and reconciled totals |
| MP-14 | Integration | Shared node-less source | Present and counted once |
| MP-15 | Domain | Distinct IDs collapse within one graph and another graph sees an ordinary file | Collision retained with project attribution and no unique binding |
| MP-16 | Integration | Outside-root shared dependency under broad scope | Observable target, never governed |
| MP-17 | Integration | Same relative source spelling under different project roots | Distinct architectural files |
| MP-18 | Domain | Identical node IDs denote different project-local files | No cross-project endpoint lookup |
| MP-19 | Domain | Identical forbidden import in two projects | One finding with both original observations |
| MP-20 | Integration | Divergent path mappings with two forbidden targets | Both destinations preserved as distinct findings |
| MP-21 | Integration | Permit one MP-20 destination | Only the offending project proves a violation |
| MP-22 | Domain | Confirm violation in A and leave the same site unresolved in B | Violated with partial coverage and B's unresolved record |
| MP-23 | Integration | Same site resolves to a package in A and a local file in B | External and component scopes evaluated independently |
| MP-24 | Domain | Different exhaustive or partial call candidates | Local candidate sets retained without confirmed candidate edges |
| MP-25 | Domain | Guessed relative target exists in another inventory | Guess stays uncertain |
| MP-26 | Integration | Type-only import of a shared contract | Import-kind filters and `TYPE_DEPENDS_ON` behave independently |
| MP-27 | Domain | Repeat a forbidden import at a second position | Distinct source occurrences retained |
| MP-28 | Integration | Public entry point present in one inventory only | Globally bound without spurious missing diagnostics |
| MP-29 | Integration | Frontend compiler resolves an import to the public entry | Access permitted |
| MP-30 | Integration | Redirect MP-29 to a private implementation | Violation with frontend evidence |
| MP-31 | Domain | Implemented component lacks its entry point in complete inventories | One missing-entry-point error |
| MP-32 | CLI | Failed project could supply the absent entry point | Undetermined availability |
| MP-33 | Domain | Selector matches only the frontend | No global empty-selection diagnostic |
| MP-34 | Domain | Component spans several compiler projects | One component with unique files and local membership views |
| MP-35 | Integration | Complete confirmed cycle in A only | Violation with a reproducible A witness |
| MP-36 | Integration | Opposite directions split between complete A and B, both components active in each | Satisfied, complete, no mixed witness or gap, explicit per-project scope |
| MP-37 | Domain | Three edges each observed by two of three projects with no common project for all three | Satisfied and complete in each graph despite pairwise overlap, no aggregate witness |
| MP-38 | Domain | Equivalent cycle in both projects | One finding with independent witnesses |
| MP-39 | Domain | Overlapping groups or equal members with different internal topology | Distinct findings preserved |
| MP-40 | Domain | Unresolved relationship can close a local cycle under one consistent assignment | Partial without violation. Remove the return path or require conflicting owners for the same file and the cycle gap disappears |
| MP-41 | Domain | Possible return could close a cycle only across contexts | No mixed-context uncertainty or violation |
| MP-42 | Domain | Selected components never coexist in any complete graph | Not applicable |
| MP-43 | CLI | First project fails, later project passes an evidence-dependent rule | Exit 4, both outcomes retained, unavailable evaluation without rule status, partial indeterminate aggregate, no unsupported absence claims |
| MP-44 | CLI | One project returns malformed JSON | Exit 4 with attributed invalid-output diagnostic |
| MP-45 | CLI | Returned configuration differs from request | Exit 4, graph rejected |
| MP-46 | CLI | All analyses fail | Outcomes and diagnostics without fabricated empty inventory |
| MP-47 | CLI | Valid graph contains a relevant inventory gap | Normal exit 0 and strict exit 3 absent higher-priority failures |
| MP-48 | CLI | Error-level violation and partial coverage | Violation and gap retained, exit 1 |
| MP-49 | CLI | Warning-level violation and partial coverage | Normal exit 0 and strict exit 3 |
| MP-50 | CLI | Confirmed error-level violation and another analysis failure | Both outcomes, violation and partial coverage retained, no spurious empty diagnostics, exit 4 in both modes |
| MP-51 | CLI | Solution-only configuration | Incomplete coverage and explicit guidance to select referenced configs |
| MP-52 | CLI | Complete project contributes zero governed files alongside an active project | `EMPTY_PROJECT_SCOPE`, normal 0 and strict 3 without other failures, no fabricated evidence gap |
| MP-53 | Integration | Shared source has mapper failure in only one project | Preserve ownership. Test hidden outgoing dependencies and hidden possible destinations separately. Only the affected context loses relevant coverage |
| MP-54 | CLI | Reorder project declarations in a valid policy | Stable report order and identical decisions |
| MP-55 | Domain | Independently permute nodes, edges, evidence, duplicate observations, unresolved records, implementation groups, candidate arrays and diagnostics | Identical statuses, coverage, exits, finding keys, canonical evidence and representative witnesses. Include MP-88’s conflicting reasons |
| MP-56 | Integration | Add an equivalent configuration under a distinct path | Stable aggregate decisions, coverage and finding keys, increased memberships and provenance |
| MP-57 | Integration | Large overlapping inventories, including a file shared by three projects | Binding counts scale with unique paths and shared-file totals reconcile |
| MP-58 | Integration | Instrument analyser requests during inspection and checking | One invocation per selected configuration per command |
| MP-59 | CLI | Invalid specification supplied to inspection or checking | Zero analyser invocations |
| MP-60 | CLI | Repeat a real checkout run with fixed inputs | Identical canonical counts, order, findings, witnesses, coverage and diagnostics. Keep stderr, elapsed time and peak memory separate |
| MP-61 | Domain | A confirms a private file import to a path inventoried only by B | Enforce the forbidden boundary and public interface in A. No membership, implementation or return edge added to A |
| MP-62 | Domain | Replace MP-61’s confirmed target with a relative-path guess | No confirmed violation from overlap. Preserve relevant uncertainty once |
| MP-63 | CLI | Frontend dynamic call and failed Backend mapper hiding possible callable declarations | Strict check exits 3 with partial forbidden-call coverage. Restore complete mapping with no callable for satisfaction, then expose a possible forbidden callable to restore uncertainty. Strict inspection alone exits 0 with known ownership and no independent mapping gap |
| MP-64 | Integration | Analyse the same Backend file successfully in another configuration | MP-63 remains partial in the first context. No imported candidate or confirmed call |
| MP-65 | Domain | A and an unassigned file import each other, B has no assigned implementation, unassigned warnings ignored | Possible assignment to B yields indeterminate before applicability |
| MP-66 | Domain | Remove the return edge in MP-65 with no other uncertainty | Complete and not applicable, no cycle gap |
| MP-67 | Domain | Collision in A and independently provable forbidden import in B using the clean membership | Exit 1, all A source IDs retained, one disputed path, B finding preserved. No dependence on ordering |
| MP-68 | Domain | Identical cycle topology using different relationship kinds in two graphs | One group, two independently reproducible witnesses with original kinds |
| MP-69 | Integration | Same package import site resolves to the same package name through separate installations | One policy-level finding with two observations. No installation identity claim |
| MP-70 | Domain | Same site confirms a violation in A and gives a relevant guessed target in B | One confirmed finding, one B uncertainty, violated with partial coverage |
| MP-71 | CLI | Browser analysis fails for a rule selecting server paths | Unbounded gap despite directory names. A cycle rule selecting only one component retains its policy-only exemption |
| MP-72 | CLI | Compare complete excluded inventory, incomplete inventory with no observed files and failed analysis | Distinguish ineffective selection, uncertain coverage and operational failure. No false empty claims |
| MP-73 | Domain | Same declaration has different project-relative IDs but uniquely matching coordinates | Two selector observations, one equivalent architectural finding and both original IDs |
| MP-74 | Domain | Different declarations share a name and file | Distinct coordinates remain separate. Remove coordinates or introduce ambiguity and require conservative separation |
| MP-75 | Integration | Package or emitted declaration corresponds to a workspace implementation | No inferred source dependency or return path. Check a governed declaration file on its own merits |
| MP-76 | Domain | Destination gap outside all applicable predicates, or exhaustive local candidates exclude the affected target | No unrelated rule indeterminacy. Removing the exhaustive bound restores relevant uncertainty |
| MP-77 | Domain | Opposing confirmed edges split across projects with identical file memberships | Complete per-project acyclicity without composition. Add both directions to A to require a violation |
| MP-78 | Domain | Only one selected component implemented locally and another implemented exclusively elsewhere | No borrowed applicability or mixed cycle. Check separately with a confirmed destination-only edge |
| MP-79 | Integration | Public file present only in A. B has an unresolved public import and a confirmed private import | Global binding, separate membership, private violation and relevant B uncertainty. Removing both imports makes no importability claim |
| MP-80 | Integration | Shared declaration matches in two projects, third inventory unavailable | Two confirmed declaration observations, zero file-node matches for a declaration-only selector, matched with partial coverage and lower bounds |
| MP-81 | CLI | Live runs of unchanged inputs and controlled differing observations at the same path | Both report unverified common snapshot in JSON and human output. Preserve conflicting evidence without claiming detected drift |
| MP-82 | Domain | Same confirmed import with different confirmed resolution methods | One finding, both resolution records. Expand grouped observations and compare with ungrouped evidence |
| MP-83 | CLI | Failed project can supply an absent interface, component or selector match | No definitive absence diagnostics. Restore a complete empty inventory to exercise the applicable absence rules |
| MP-84 | CLI | Run MP-63 under `project` and equivalent one-item `projects` | Same corrected indeterminate verdict, partial coverage and strict exit 3. Restoring complete evidence with no callable clears both |
| MP-85 | Domain | A confirms an import to `backend/internal.ts` absent from both inventories. B's bounded missing path is exactly that file | A's cross-component prohibition is indeterminate with B's binding gap identified. No inferred owner or confirmed violation |
| MP-86 | Domain | Change only B's gap in MP-85 to `backend/unrelated.ts`. B cannot originate a selected dependency | A's destination gap disappears, the rule is satisfied with complete coverage and the independent inventory warning remains |
| MP-87 | Domain | A confirms Frontend → Backend with the Backend implementation missing locally. The bounded gap could supply a return edge | Partial local cycle coverage without a witness. Move the only gap to B, with no B frontend and no other possible local return. Neither context borrows a return edge |
| MP-88 | CLI | A imports an unresolved specifier with both `unknown-package` and `unresolved-module` at one site. B → A is confirmed in the same graph. Reverse the records | Both orders yield partial indeterminate A-to-B prohibition and cycle check, strict exit 3. Remove `unresolved-module` and require complete satisfaction of both |
| MP-89 | Domain | Repeat identical unresolved import records with a matching fallback edge | One logical occurrence with both evidence forms and duplicate provenance. No additional finding or confirmed destination |
| MP-90 | Integration | Shuffle unresolved calls, candidate groups, candidate lists and diagnostics | Identical canonical output and decisions. A duplicate group for the same call key remains invalid in either order |
| MP-91 | CLI | Confirmed and uncertain target matches, complete mapping, no eligible rule source | Partial selector count, no empty-target diagnostic, complete inapplicable rule, both strict commands exit 0. Add an eligible open call that can reach a hidden forbidden target and require only strict checking to block |
| MP-92 | Domain | One project has A → B, B → A, B → C and C → A | One SCC finding for A, B, C with all four edges and representative A → B → A. Shuffling edges preserves that witness |
| MP-93 | Domain | Supply equivalent SCC evaluations with distinct valid local witnesses directly to reconciliation | One finding, both original witnesses preserved. Changing an internal directed pair while retaining strong connectivity splits the groups |
| MP-94 | CLI | Run default and singular policies through corrected coverage and conflicting-record fixtures | Preserve version 1 fields and structure, document changed diagnostics and verdicts, and keep unaffected legacy fixtures stable |
