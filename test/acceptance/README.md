# Phase I acceptance tests

Run `npm run audit -- phase-i` from the repository root. This is separate from the
Vitest environment checks. The audit builds in a temporary directory, prints the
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
