# Daggerwing

Daggerwing helps developers and [AI coding agents](#using-daggerwing-with-ai-coding-agents) check how a TypeScript project follows its
intended architecture. You can find files that no component owns, spot overlapping responsibilities and check that each component
provides the public entry points its consumers expect.

## Table of contents

- [Features](#features)
- [Requirements](#requirements)
- [Build from source](#build-from-source)
- [Quick start](#quick-start)
- [Using Daggerwing with AI coding agents](#using-daggerwing-with-ai-coding-agents)
- [Architectural specification language](#architectural-specification-language)
    - [Write your first policy](#write-your-first-policy)
    - [Choose which files to govern](#choose-which-files-to-govern)
    - [Assign files to components](#assign-files-to-components)
    - [Classify files](#classify-files)
    - [Declare public interfaces](#declare-public-interfaces)
    - [Define constraints](#define-constraints)
    - [Select sources and destinations](#select-sources-and-destinations)
    - [Select relationships](#select-relationships)
    - [Complete Commerce policy](#complete-commerce-policy)
    - [Editor support](#editor-support)
- [CLI reference](#cli-reference)
    - [Show help](#show-help)
    - [Validate a policy](#validate-a-policy)
    - [Inspect a TypeScript project](#inspect-a-typescript-project)
    - [Check mapping coverage](#check-mapping-coverage)
    - [Exit codes](#exit-codes)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## Features

- [Validate an architectural policy](#validate-a-policy) before you write any TypeScript.
- [Find unassigned files and conflicting owners](#assign-files-to-components).
- [Check which files belong to each layer or runtime environment](#classify-files).
- [Find missing or incorrectly owned entry points](#declare-public-interfaces).
- [See which files, declarations and packages a rule selects](#select-sources-and-destinations).
- [Fail a CI check when Daggerwing cannot establish mapping coverage](#check-mapping-coverage).

**Phase I covers policy validation and architectural mapping.** For example, Daggerwing can confirm that Payments owns its public
entry point. Checking whether Orders bypasses that entry point and calls the payment provider directly is planned for Phase II.
See the [technical whitepaper](whitepaper.md) for the architecture and roadmap.

## Requirements

- Use **Linux** with **Node.js 26.x** starting with 26.15.1 (`>=26.15.1 <27`) and npm.
- Keep npm optional dependencies enabled. The TypeScript compiler uses a native executable for your platform.
- To inspect a project, install its dependencies and make sure its TypeScript configuration includes the files you want to check.

## Build from source

Run these commands from the Daggerwing repository root. If you use nvm, run `nvm use` first to select the pinned Node.js version.

```sh
npm ci
npm run build
DAGGERWING="$PWD/dist/cli.js"
```

The build produces the CLI and a [JSON Schema for your editor](#editor-support). The examples below use `"$DAGGERWING"` so you can
run the same executable from different projects in this shell.

## Quick start

Try the bundled [Commerce project](test/acceptance/commerce) from the Daggerwing repository root.

```sh
cd test/acceptance/commerce
"$DAGGERWING" -validate
"$DAGGERWING" -inspect -strict
```

The first command checks the [Commerce policy](#complete-commerce-policy). The second checks it against the source files.
Both should exit with code 0. Look for these results in the inspection report.

| Question | Where to look | Expected result |
| --- | --- | --- |
| Does every file have an owner? | `summary` | All five governed files are assigned. |
| Which files belong to Orders? | `components` | Orders owns `src/orders/CancelOrder.ts`. Payments owns the other four files. |
| Which layers are in use? | `files` | Two files belong to Application and one to Infrastructure. The other two need no layer. |
| Is the Payments API available? | `interfaces` | The state of `src/payments/index.ts` is `bound`. |

You will also see an `EMPTY_SELECTION` diagnostic. The external import rule names `node:crypto`, which Commerce never imports.
An empty selection is informational.

To try Daggerwing on your own project, change to its root directory and [write your first policy](#write-your-first-policy).

## Using Daggerwing with AI coding agents

An agent with terminal access can inspect the project before and after a change. For example, ask it to check where a new payment
provider belongs before it creates the file.

> Inspect the Commerce project. Find the component and layer that own the existing payment provider. Add the new provider alongside
> it, then run strict inspection again. Report the new file's owner and layer, and flag any changes to the public entry points.

The agent can use `files` to check the new file directly. A successful exit alone cannot tell you whether it landed in the intended
layer. Two different layers might both be valid under the policy.

## Architectural specification language

### Write your first policy

Create `daggerwing.json` in the directory where you want to run Daggerwing. Start by assigning files to components.
The following policy expects every file under `src/` in the TypeScript project to belong to either Orders or Payments.

```json
{
	"version": 1,
	"scope": {
		"include": ["src/**"],
		"unassigned": "error"
	},
	"components": {
		"orders": { "include": ["src/orders/**"] },
		"payments": { "include": ["src/payments/**"] }
	},
	"constraints": []
}
```

Replace the component names and patterns with your own, then check the result.

```sh
"$DAGGERWING" -validate
"$DAGGERWING" -inspect
```

Only `version`, `components` and `constraints` are required. Keep `constraints` empty while you work out which files belong together.

| Field                 | What to write                                                                 |
| --------------------- | ----------------------------------------------------------------------------- |
| `version`             | **Required.** The number `1`.                                                 |
| `components`          | **Required.** At least one named component with file patterns.                |
| `constraints`         | **Required.** An array of rules. Use `[]` to check the mapping alone.         |
| `project`             | Path to the TypeScript configuration. Defaults to `./tsconfig.json`.          |
| `scope`               | Which files to govern and how to handle files with no owner.                  |
| `classifications`     | Named dimensions such as layer or runtime, each with its own possible values. |
| `interfaces`          | Named sets of public entry files for components.                              |
| `name`, `description` | Optional text for people reading the policy.                                  |
| `$schema`             | An editor hint. See [Editor support](#editor-support).                        |

Write UTF-8 JSON. Comments, trailing commas, duplicate keys, unknown fields and `null` are invalid. Identifiers start with a lowercase ASCII
letter and use lowercase letters, digits and single hyphens between groups. For example, `payments-api` is valid and `Payments_API` is
invalid. References are case-sensitive and may precede their declarations. A classification value belongs to its own dimension, so two
dimensions can use the same value ID.

### Choose which files to govern

Daggerwing uses [Metalmark](https://github.com/NickChach/metalmark) to inspect one TypeScript project. By default it reads
`./tsconfig.json`. Set `"project": "config/tsconfig.json"` to select a nested configuration. All patterns and entry points remain
relative to the directory containing `daggerwing.json`.

By default, Daggerwing governs every source file the project reports under that directory. Use `scope.include` to select a subset
and `scope.exclude` to remove files. A matching exclusion always wins. A file outside scope can still appear as a dependency target.

| Pattern           | Matches                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `src/orders/**`   | Every file below `src/orders/`, at any depth.                                             |
| `src/*.ts`        | TypeScript files directly under `src/`, including `src/.config.ts`.                       |
| `src/**/Order.ts` | Both `src/Order.ts` and `src/orders/archive/Order.ts`.                                    |
| `src/v?/index.ts` | `src/v1/index.ts` and `src/v2/index.ts`. The `?` consumes exactly one Unicode code point. |

Patterns match the whole path and preserve case. Use `/` as the separator. A leading `./` is optional. A single `*` stays within one
segment. A double star must occupy a whole segment. Characters such as `!`, brackets and braces are literal. Absolute paths, drive prefixes,
backslashes, empty segments, trailing slashes and internal `.` or `..` segments are invalid.

### Assign files to components

Give each component a non-empty `include` array. You can also supply an `exclude` array and a `description`. Every declaration
inherits its file's owner. If two components match the same file, inspection fails even when one pattern is more specific.
You can declare a component before it has any files.

Suppose you add `src/shared/Money.ts` to the project in the first example. Neither component owns it. The policy sets
`scope.unassigned` to `error`, so inspection reports `UNASSIGNED_FILE` and exits with code 1.

| What you want to do | How to express it |
| --- | --- |
| Give the file an owner | Add `"shared": { "include": ["src/shared/**"] }` inside `components`. |
| Keep track of unassigned files while adopting the policy | Use `"unassigned": "warning"` in `scope`. This is the default. |
| Count unassigned files without reporting each one | Use `"unassigned": "ignore"` in `scope`. |
| Leave the directory outside the architecture | Add `"exclude": ["src/shared/**"]` to `scope`. |

### Classify files

The [Commerce policy](#complete-commerce-policy) assigns `src/payments/infrastructure/provider.ts` to Payments and classifies it
as Infrastructure. To describe where the code runs, add a second dimension such as `runtime` alongside `layer`. Daggerwing
evaluates each dimension independently.

Each dimension needs a non-empty `values` object. Each value has a required `include` array and an optional `exclude` array. Matching two
values in one dimension is an error.

| How you write the dimension                              | Which files must have a value                                   |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| Omit `requiredFor`                                       | None. Matching files still receive a value.                     |
| `"requiredFor": {}`                                      | Every governed file.                                            |
| `"requiredFor": { "component": ["orders", "payments"] }` | Files owned by either component.                                |
| Add `exclude` inside `requiredFor`                       | The selected files except those matching the excluded patterns. |

For example, adding `src/payments/helpers/format.ts` to Commerce produces `REQUIRED_VALUE_MISSING`. Payments owns it, but neither layer
pattern matches. The entry file `src/payments/index.ts` is exempt. An exemption removes the obligation to have a value. It does not prevent
a matching value from being assigned.

### Declare public interfaces

In Commerce, Orders imports the refund operation through `src/payments/index.ts`. The policy gives this entry point the name
`payments-api`. Use that name when you [define an access rule](#define-constraints).

An architectural interface names the files through which consumers should enter a component. Give it one `component`, a non-empty
`entryPoints` array of exact file paths and an optional `description`. Wildcards are invalid here. List multiple entry files on one
interface to offer alternatives.

Inspection reports each entry as `bound` when the declared component uniquely owns it. A file that exists outside scope or belongs to the
wrong component is `invalid`. An absent file is `planned` for an empty component and `missing` for an implemented one. If the evidence
cannot establish readiness, the result is `undetermined`.

### Define constraints

A constraint describes a dependency rule. Daggerwing currently validates the rule and counts the elements it selects.
The [Commerce policy](#complete-commerce-policy) includes an example of each operator.

Each rule requires a unique `id` and a `type`. You may add `description`, `rationale` and `severity` (`error` by default, or `warning`).
Only the additional fields listed for its type are accepted.

| Type             | Intent                                                           | Required fields beyond `id` and `type` | Optional fields                                                            |
| ---------------- | ---------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `forbid`         | Prohibit matching dependencies.                                  | `from`, `to`                           | `scope` (defaults to `all`), `relationships`                               |
| `allow-only`     | Restrict destinations within the selected scope.                 | `from`, `to`, `scope`                  | `relationships`                                                            |
| `access-through` | Require imports into another component to use a named interface. | `from`, `interface`                    | None                                                                       |
| `acyclic`        | Prevent dependency cycles between components.                    | None                                   | `components` (non-empty list, defaults to all components), `relationships` |

A constraint's `scope` selects dependencies. Use `internal` for the same owner, `cross-component` for different governed owners, `external`
for resolved packages including Node built-ins, or `all` for every destination. A file outside governance is still a file. It does not
become an external package.

### Select sources and destinations

Use `from` to select sources and `to` to select destinations. To select everything in that position, use `{ "all": true }` alone. Otherwise,
supply at least one of the following fields.

| Field            | Example                                        | Meaning                                                   |
| ---------------- | ---------------------------------------------- | --------------------------------------------------------- |
| `component`      | `"component": ["orders", "payments"]`          | Either owner.                                             |
| `classification` | `"classification": { "layer": "application" }` | The file has the specified value in each named dimension. |
| `file`           | `"file": "src/orders/**"`                      | A file or an element declared in a matching file.         |
| `kind`           | `"kind": ["function", "method"]`               | Either element kind.                                      |
| `name`           | `"name": "refund"`                             | The exact declaration name reported by Metalmark.         |
| `package`        | `"package": "node:crypto"`                     | An exact resolved package name. Only valid in `to`.       |

All fields must match together. Each field except `classification` accepts one value or a non-empty array of alternatives. For
`classification`, give each dimension one value or an array of alternatives. Use the singular `classification` when selecting values
declared under the plural `classifications`.

Supported kinds are `file`, `package`, `function`, `class`, `interface`, `type-alias`, `enum`, `enum-member`, `variable`, `method`,
`property`, `ipc-handler`, `ipc-channel` and `ipc-bridge`.

For example, the Commerce rule `orders-provider-calls` selects elements owned by Payments **and** classified as infrastructure.
Both `provider.ts` and its function `refundWithProvider` match. Add `"kind": "function"` to the `to` selector to select just the function.

### Select relationships

Omit `relationships` to select `IMPORTS`, `CALLS`, `TYPE_DEPENDS_ON`, `EXTENDS`, `IMPLEMENTS`, `READS`, `WRITES`, `REFERENCES` and
`RENDERS`. To choose a different set, supply a non-empty array. The list replaces the defaults. Include `IPC` or `TESTS` explicitly when you
need them.

A string such as `"IMPORTS"` selects all forms of that relationship. The object form
`{ "kind": "IMPORTS", "importKind": ["runtime", "dynamic"] }` narrows the selection. Only `IMPORTS` accepts `importKind`. Its values are
`type-only`, `runtime`, `side-effect`, `dynamic` and `require`. The `access-through` operator always covers all import forms, including
re-exports.

Run `"$DAGGERWING" -validate` after editing a rule. For example, an `IMPORTS` rule with `"from": { "kind": "function" }` fails with
`IMPOSSIBLE_ENDPOINTS` because imports originate at files. Use `"kind": "file"` or select the owning component instead.

### Complete Commerce policy

This is the [policy used in the quick start](test/acceptance/commerce/daggerwing.json). Notice how the public entry file belongs
to Payments but is exempt from the layer requirement. The `payments-entry` rule refers to the interface by name, so you can change
its entry points in one place.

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

### Editor support

To enable completion and structural validation, copy `dist/daggerwing.schema.json` alongside your policy and add
`"$schema": "./daggerwing.schema.json"` at the top level. The CLI ignores this hint. Run `-validate` to check references and
endpoint compatibility, then `-inspect` to check the policy against the project.

## CLI reference

Run `-validate` and `-inspect` from the directory containing `daggerwing.json`. Daggerwing reads only the policy in that directory.
Both commands write one JSON report to stdout. Metalmark's stderr stays separate.

### Show help

```sh
"$DAGGERWING" -help
```

Run `-help` on its own from any directory to see the available commands and exit codes in plain text.

### Validate a policy

```sh
"$DAGGERWING" -validate
```

Check the document for malformed JSON, duplicate keys, invalid field values, unknown references and impossible relationships.
You can run this command before the TypeScript configuration or any source files exist.

When validation fails, use the diagnostic's `path` to find the affected property. For example, `/constraints/0/interface`
points to the interface named by the first constraint.

### Inspect a TypeScript project

```sh
"$DAGGERWING" -inspect
```

Daggerwing validates the policy first. If validation succeeds, it loads the project's source inventory and maps each file to the
architecture. A completed inspection includes the following fields even when it finds mapping errors.

| Field | What to look for |
| --- | --- |
| `project` | The TypeScript configuration used for the inspection. |
| `summary` | Source and governed file counts, including unassigned files, ambiguous owners and path collisions. |
| `files` | Each file's scope, candidate owners, classifications and declaration IDs. |
| `components` | The files assigned to each component, including an empty list for a planned component. |
| `classifications` | Counts for each dimension, including missing, conflicting and undetermined values. |
| `interfaces` | The owner and readiness of each public entry point. |
| `selections` | Definite and possible matches for each explicit source or destination selector. |
| `diagnostics` | Mapping issues and original analyser diagnostics. |

For example, the `from` selector of `payments-entry` matches two elements in Commerce. One is `CancelOrder.ts` and the other is its
`cancelOrder` function. Only the file can originate an import. The count describes the selector before any relationship filter applies.

### Check mapping coverage

```sh
"$DAGGERWING" -inspect -strict
```

Use strict inspection in CI to catch gaps such as a policy that selects no files. If you also want every governed file to have an
owner, set `scope.unassigned` to `error`. Strict mode alone leaves the default warning in place.

An unknown owner can still prevent Daggerwing from deciding whether a layer is required. In that case strict inspection reports
incomplete coverage even if you have suppressed ownership warnings.

### Exit codes

| Exit code | Status                  | Meaning                                                                                      |
| --------- | ----------------------- | -------------------------------------------------------------------------------------------- |
| 0         | `success`               | The requested checks passed. Warnings and informational messages may remain.                 |
| 1         | `failed`                | A mapping error was found, such as ambiguous ownership or a missing required classification. |
| 2         | `invalid-specification` | The policy is missing or invalid.                                                            |
| 3         | `indeterminate`         | Strict inspection could not establish mapping coverage.                                      |
| 4         | `operational-error`     | Invalid arguments, an I/O error or an analysis failure prevented completion.                 |

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `POLICY_NOT_FOUND` | Run the command in the directory containing `daggerwing.json`. Daggerwing does not search parent directories. |
| `UNKNOWN_REFERENCE` | Follow the diagnostic's `path` and check the spelling and case of the referenced ID. |
| `EMPTY_SCOPE` | Check which files the TypeScript project includes, then check the policy's root-relative paths. |
| `AMBIGUOUS_OWNER` | Compare the components in `candidates`. Narrow an inclusion or add an exclusion to one component. |
| `MISSING_ENTRY_POINT` | Check the exact filename and confirm the selected TypeScript project includes it. |
| `ANALYSIS_FAILED` | Check the project configuration and read Metalmark's error output on stderr. |

## Development

From the repository root, run `npm run typecheck` and `npm test`. Use `npm run test:watch` to rerun tests as you edit.

Run `npm run audit -- phase-i` for the [Phase I acceptance suite](test/acceptance/README.md). It builds a fresh copy of the CLI
and checks each numbered criterion in the [technical whitepaper](whitepaper.md).
