# Daggerwing

[![npm version](https://img.shields.io/npm/v/daggerwing)](https://www.npmjs.com/package/daggerwing)
[![npm downloads](https://img.shields.io/npm/dm/daggerwing)](https://www.npmjs.com/package/daggerwing)
[![License](https://img.shields.io/github/license/NickChach/daggerwing)](LICENSE)

Daggerwing helps developers and [AI coding agents](#using-daggerwing-with-ai-coding-agents) check how a TypeScript project follows its
intended architecture. You can find files that no component owns, spot overlapping responsibilities and check that each component provides
the public entry points its consumers expect.

## Table of contents

- [Features](#features)
- [Requirements](#requirements)
- [Install the preview](#install-the-preview)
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
    - [Check architectural conformance](#check-architectural-conformance)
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
- [Check dependencies, entry points and component cycles](#check-architectural-conformance) with source locations for each violation.

For example, Orders can import the approved Payments entry point and still call the payment provider directly if someone redirects a
re-export. Daggerwing checks the import and the resolved call independently. See the [technical whitepaper](whitepaper.md) for the
architecture and roadmap.

## Requirements

- Use **Linux** with **Node.js 26.x** starting with 26.15.1 (`>=26.15.1 <27`) and npm.
- Keep npm optional dependencies enabled. The TypeScript compiler uses a native executable for your platform.
- To inspect or check a project, install its dependencies and make sure its TypeScript configuration includes the files you want to check.

## Install the preview

The npm preview covers policy validation, project inspection and architectural checks. CLI options and report formats may change between
previews. Static analysis can leave dependencies unresolved, particularly calls through runtime values. Read the
[coverage guidance](#check-architectural-conformance) before making a check mandatory in CI.

Try `npx daggerwing@preview -help` or install the preview in the TypeScript project you want to check. The package includes the CLI and
editor schema. npm installs the matching Metalmark version as a dependency.

```sh
npm install --save-dev daggerwing@preview
DAGGERWING="$PWD/node_modules/.bin/daggerwing"
"$DAGGERWING" -help
```

The examples use the `DAGGERWING` variable in the same shell.

## Build from source

Run these commands from the Daggerwing repository root. If you use nvm, run `nvm use` first to select the pinned Node.js version.

```sh
npm ci
npm run build
DAGGERWING="$PWD/dist/cli.js"
```

The build produces the CLI and a [JSON Schema for your editor](#editor-support). The examples below use `"$DAGGERWING"` so you can run the
same executable from different projects in this shell.

## Quick start

From your TypeScript project root, create a `daggerwing.json` beside `tsconfig.json`. This example assigns every file under `src/` to one
component. It checks ownership only. Adapt the path to your project.

```json
{
	"version": 1,
	"scope": { "include": ["src/**"], "unassigned": "error" },
	"components": { "app": { "include": ["src/**"] } },
	"constraints": []
}
```

```sh
"$DAGGERWING" -validate
"$DAGGERWING" -inspect -strict
```

Check that the report includes the files you expect. Then [split the project into components](#write-your-first-policy) and
[define constraints](#define-constraints) before running `"$DAGGERWING" -check -strict`.

### Try the Commerce example

With a source checkout, try the [Commerce project](https://github.com/NickChach/daggerwing/tree/main/test/acceptance/commerce) from the
Daggerwing repository root.

```sh
cd test/acceptance/commerce
"$DAGGERWING" -validate
"$DAGGERWING" -inspect -strict
"$DAGGERWING" -check -human
```

The first command validates the [Commerce policy](#complete-commerce-policy). The second maps the source files. The third reports all four
constraints as satisfied. All three commands should exit with code 0. Look for these results in the inspection report.

| Question                       | Where to look | Expected result                                                                         |
| ------------------------------ | ------------- | --------------------------------------------------------------------------------------- |
| Does every file have an owner? | `summary`     | All five governed files are assigned.                                                   |
| Which files belong to Orders?  | `components`  | Orders owns `src/orders/CancelOrder.ts`. Payments owns the other four files.            |
| Which layers are in use?       | `files`       | Two files belong to Application and one to Infrastructure. The other two need no layer. |
| Is the Payments API available? | `interfaces`  | The state of `src/payments/index.ts` is `bound`.                                        |

You will also see an `EMPTY_SELECTION` diagnostic. The external import rule names `node:crypto`, which Commerce never imports. An empty
selection is informational.

To try Daggerwing on your own project, change to its root directory and [write your first policy](#write-your-first-policy).

## Using Daggerwing with AI coding agents

If your agent supports skills, install the [Daggerwing skill](https://github.com/NickChach/nc-stack/tree/main/skills/daggerwing) from
nc-stack. It teaches the agent how to write and validate a `daggerwing.json` policy, from assigning files to components to defining
public entry points and dependency rules. The agent can also use an existing policy to decide where code belongs and check proposed
dependencies. See the [setup instructions and example prompt](https://github.com/NickChach/nc-stack#daggerwing-setup).

An agent with terminal access can inspect the project before and after a change. For example, ask it to check where a new payment provider
belongs before it creates the file.

> Inspect the Commerce project. Find the component and layer that own the existing payment provider. Add the new provider alongside it, then
> run strict inspection again. Report the new file's owner and layer, and flag any changes to the public entry points.

The agent can use `files` to check the new file directly. A successful exit alone cannot tell you whether it landed in the intended layer.
Two different layers might both be valid under the policy.

## Architectural specification language

### Write your first policy

Create `daggerwing.json` in the directory where you want to run Daggerwing. Start by assigning files to components. The following policy
expects every file under `src/` in the TypeScript project to belong to either Orders or Payments.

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

### Policy keys

Write one UTF-8 JSON object. The first three keys are required. All others are optional.

| Key               | Accepted JSON value                                                                               | If omitted          |
| ----------------- | ------------------------------------------------------------------------------------------------- | ------------------- |
| `version`         | The number `1`. The string `"1"` is invalid.                                                      | Required            |
| `components`      | A non-empty object mapping component IDs to [component definitions](#assign-files-to-components). | Required            |
| `constraints`     | An array of [constraint objects](#define-constraints). Use `[]` to check the file mapping alone.  | Required            |
| `project`         | A literal path string to one TypeScript configuration file.                                       | `"./tsconfig.json"` |
| `projects`        | A non-empty array of configuration paths. Mutually exclusive with `project`.                     | Use `project`       |
| `scope`           | A [file selection object](#choose-which-files-to-govern).                                         | `{}`                |
| `classifications` | An object mapping dimension IDs to [dimension definitions](#classify-files).                      | `{}`                |
| `interfaces`      | An object mapping interface IDs to [interface definitions](#declare-public-interfaces).           | `{}`                |
| `name`            | Text naming the policy.                                                                           | No name             |
| `description`     | Text explaining the policy.                                                                       | No description      |
| `$schema`         | Text used as an [editor hint](#editor-support). Daggerwing ignores it during evaluation.          | No hint             |

`-validate` accepts a list such as `"projects": ["tsconfig.json", "app/tsconfig.json"]` without opening either file.
Paths are relative to the policy directory. A leading `./` is ignored when checking for duplicates, and case is preserved.
If both selection keys are absent, Daggerwing uses `./tsconfig.json`.

In this development build, `-inspect` and `-check` analyse each listed configuration separately in normalised path order.
A failed analysis leaves the remaining configurations eligible for analysis. Diagnostics and stderr identify the project.
Aggregate inspection and rule evaluation are still pending, so both commands return exit code 4 for lists, even after
successful collection. Use `project` for a complete single-project report.

The following rules apply at every level.

- **Text** is a string containing at least one character other than a space, tab, carriage return or newline.
- **IDs** are strings matching `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`. For example, `payments-api` is valid and `Payments_API` is invalid.
  References must match declared IDs and may precede their declarations. Two dimensions can reuse a value ID.
- **Arrays** require square brackets even for one item unless the key explicitly accepts a single value too.
- Keys and values are case-sensitive. Each object accepts only the keys listed for it. Comments, trailing commas, duplicate keys, unpaired
  Unicode surrogates and `null` are invalid.

### Choose which files to govern

Daggerwing uses [Metalmark](https://github.com/NickChach/metalmark) to inspect one TypeScript project. By default it reads
`./tsconfig.json`. Set `"project": "config/tsconfig.json"` to select a nested configuration. All patterns and entry points remain relative
to the directory containing `daggerwing.json`.

At the top level, `scope` (singular) accepts an object with three optional keys. Omitting `scope` and writing `"scope": {}` have the same
effect.

| Key          | Accepted JSON value                                                                                                                     | If omitted                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `include`    | A non-empty array of pattern strings. A file must match at least one.                                                                   | All reported source files under the policy directory |
| `exclude`    | An array of pattern strings. Any match overrides `include`.                                                                             | `[]`                                                 |
| `unassigned` | One string. `"error"` fails inspection, `"warning"` reports each file without failing inspection, and `"ignore"` only counts the files. | `"warning"`                                          |

For example, replace the first policy's `scope` value with this object to exempt files ending in `.test.ts` and warn about governed files
without an owner.

```json
{
	"include": ["src/**"],
	"exclude": ["src/**/*.test.ts"],
	"unassigned": "warning"
}
```

Excluded files can still appear as dependency targets. Inside a [constraint](#define-constraints), `scope` takes a string and selects
dependencies.

#### Paths and patterns

Literal paths and patterns are non-empty strings. Only patterns allow the wildcards `*` and `?`.

| Pattern           | Matches                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `src/orders/**`   | Every file below `src/orders/`, at any depth.                                             |
| `src/*.ts`        | TypeScript files directly under `src/`, including `src/.config.ts`.                       |
| `src/**/Order.ts` | Both `src/Order.ts` and `src/orders/archive/Order.ts`.                                    |
| `src/v?/index.ts` | `src/v1/index.ts` and `src/v2/index.ts`. The `?` consumes exactly one Unicode code point. |

Patterns match the whole path and preserve case. Use `/` as the separator. A leading `./` is optional. A single `*` stays within one
segment. A double star must occupy a whole segment. Characters such as `!`, brackets and braces are literal. Absolute paths, drive prefixes,
backslashes, NUL characters, empty segments, trailing slashes and internal `.` or `..` segments are invalid.

### Assign files to components

Each key in `components` is an ID such as `orders`. Its value is an object with the following keys.

| Key           | Accepted JSON value                                                       | If omitted     |
| ------------- | ------------------------------------------------------------------------- | -------------- |
| `include`     | A non-empty array of pattern strings. Any match selects a governed file.  | Required       |
| `exclude`     | An array of pattern strings that remove matches from this component only. | `[]`           |
| `description` | Text explaining the component.                                            | No description |

Every declaration inherits its file's owner. If two components match the same file, inspection fails even when one pattern is more specific.
You can declare a component before it has any files.

Suppose you add `src/shared/Money.ts` to the project in the first example. Neither component owns it. The policy sets `scope.unassigned` to
`error`, so inspection reports `UNASSIGNED_FILE` and exits with code 1.

| What you want to do                                      | How to express it                                                     |
| -------------------------------------------------------- | --------------------------------------------------------------------- |
| Give the file an owner                                   | Add `"shared": { "include": ["src/shared/**"] }` inside `components`. |
| Keep track of unassigned files while adopting the policy | Use `"unassigned": "warning"` in `scope`. This is the default.        |
| Count unassigned files without reporting each one        | Use `"unassigned": "ignore"` in `scope`.                              |
| Leave the directory outside the architecture             | Add `"exclude": ["src/shared/**"]` to `scope`.                        |

### Classify files

The [Commerce policy](#complete-commerce-policy) assigns `src/payments/infrastructure/provider.ts` to Payments and classifies it as
Infrastructure. To describe where the code runs, add a second dimension such as `runtime` alongside `layer`. Daggerwing evaluates each
dimension independently.

Each key in `classifications` is a dimension ID such as `layer`. Its value is an object with two possible keys.

| Key           | Accepted JSON value                                                                                    | If omitted                                               |
| ------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `values`      | A non-empty object mapping value IDs such as `application` to objects containing file patterns.        | Required                                                 |
| `requiredFor` | An object selecting files that must receive a value. An empty object `{}` selects every governed file. | No file needs a value. Matching files still receive one. |

Each object inside `values` requires `include` (a non-empty array of pattern strings) and optionally accepts `exclude` (an array of pattern
strings, default `[]`). Matching two values in one dimension is an error.

Both keys inside `requiredFor` are optional.

| Key         | Accepted JSON value                                                                                        | If omitted                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `component` | One component ID or a non-empty array of IDs such as `["orders", "payments"]`. Any listed owner qualifies. | All governed files, including unassigned files |
| `exclude`   | An array of pattern strings exempting matching files from the requirement.                                 | `[]`                                           |

For example, adding `src/payments/helpers/format.ts` to Commerce produces `REQUIRED_VALUE_MISSING`. Payments owns it, but neither layer
pattern matches. The entry file `src/payments/index.ts` is exempt. An exemption removes the obligation to have a value. It does not prevent
a matching value from being assigned.

### Declare public interfaces

In Commerce, Orders imports the refund operation through `src/payments/index.ts`. The policy gives this entry point the name `payments-api`.
Use that name when you [define an access rule](#define-constraints).

Each key in `interfaces` is an interface ID. Its value describes where consumers should enter the component.

| Key           | Accepted JSON value                                                                                                      | If omitted     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `component`   | One component ID string, such as `"payments"`.                                                                           | Required       |
| `entryPoints` | A non-empty array of literal path strings, such as `["src/payments/index.ts"]`. Each path is an alternative entry point. | Required       |
| `description` | Text explaining the interface.                                                                                           | No description |

Inspection reports each entry as `bound` when the declared component uniquely owns it. A file that exists outside scope or belongs to the
wrong component is `invalid`. An absent file is `planned` for an empty component and `missing` for an implemented one. If the evidence
cannot establish readiness, the result is `undetermined`.

### Define constraints

A constraint describes a dependency rule. Use `-inspect` to see which elements it selects and `-check` to evaluate it. The
[Commerce policy](#complete-commerce-policy) includes an example of each operator.

Each item in `constraints` is an object. All four rule types share these keys.

| Key           | Accepted JSON value                              | If omitted     |
| ------------- | ------------------------------------------------ | -------------- |
| `id`          | An ID string unique across the constraint array. | Required       |
| `type`        | One string from the Type column below.           | Required       |
| `severity`    | `"error"` or `"warning"`.                        | `"error"`      |
| `description` | Text describing the rule.                        | No description |
| `rationale`   | Text explaining why the rule exists.             | No rationale   |

The `type` determines which additional keys the object accepts.

| Type             | Intent                                                           | Required fields beyond `id` and `type` | Optional fields                                                            |
| ---------------- | ---------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `forbid`         | Prohibit matching dependencies.                                  | `from`, `to`                           | `scope` (defaults to `all`), `relationships`                               |
| `allow-only`     | Restrict destinations within the selected scope.                 | `from`, `to`, `scope`                  | `relationships`                                                            |
| `access-through` | Require imports into another component to use a named interface. | `from`, `interface`                    | None                                                                       |
| `acyclic`        | Prevent dependency cycles between components.                    | None                                   | `components` (non-empty list, defaults to all components), `relationships` |

- `from` and `to` each take one [selector object](#select-sources-and-destinations). For `access-through`, `from` must be able to select
  files.
- `interface` takes one interface ID string, such as `"payments-api"`.
- `components` takes a non-empty array of component ID strings, such as `["orders", "payments"]`.
- `relationships` takes a non-empty [array of relationship names or objects](#select-relationships).
- `scope` takes exactly one of the following strings.

| Value               | Dependencies selected                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| `"all"`             | Every destination, including files outside governance.                                                   |
| `"internal"`        | Source and destination belong to the same component.                                                     |
| `"cross-component"` | Source and destination belong to different governed components.                                          |
| `"external"`        | The destination is a resolved package, including a Node built-in. Files outside governance remain files. |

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

All fields must match together. Each field in the table except `classification` accepts one string or a non-empty array of alternative
strings. Use component IDs for `component`, patterns for `file`, and text for `name` and `package`.

For `classification`, use a non-empty object mapping each dimension ID to one of its value IDs or a non-empty array of those IDs. For
example, `"classification": { "layer": ["application", "infrastructure"], "runtime": "server" }` selects either layer and requires the
server runtime. Declare the dimensions and their values under the plural `classifications`.

Supported kinds are `file`, `package`, `function`, `class`, `interface`, `type-alias`, `enum`, `enum-member`, `variable`, `method`,
`property`, `ipc-handler`, `ipc-channel` and `ipc-bridge`.

For example, the Commerce rule `orders-provider-calls` selects elements owned by Payments **and** classified as infrastructure. Both
`provider.ts` and its function `refundWithProvider` match. Add `"kind": "function"` to the `to` selector to select just the function.

### Select relationships

Omit `relationships` to select `IMPORTS`, `CALLS`, `TYPE_DEPENDS_ON`, `EXTENDS`, `IMPLEMENTS`, `READS`, `WRITES`, `REFERENCES` and
`RENDERS`. To choose a different set, supply a non-empty array. The list replaces the defaults. Include `IPC` or `TESTS` explicitly when you
need them.

Each item can be one of the eleven names above as a string or an object. You can mix both forms in one array. For example,
`"relationships": ["CALLS", { "kind": "IMPORTS", "importKind": ["runtime", "dynamic"] }]` selects calls and two forms of import.

| Key          | Accepted JSON value                                                                                                                                   | If omitted       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `kind`       | One relationship name string. For example, `{ "kind": "CALLS" }` is equivalent to `"CALLS"`.                                                          | Required         |
| `importKind` | Only for `"IMPORTS"`. One string or a non-empty array of strings drawn from `"type-only"`, `"runtime"`, `"side-effect"`, `"dynamic"` and `"require"`. | All import forms |

The `access-through` operator always covers all import forms, including re-exports.

Run `"$DAGGERWING" -validate` after editing a rule. For example, an `IMPORTS` rule with `"from": { "kind": "function" }` fails with
`IMPOSSIBLE_ENDPOINTS` because imports originate at files. Use `"kind": "file"` or select the owning component instead.

### Complete Commerce policy

This is the [policy used in the quick start](test/acceptance/commerce/daggerwing.json). Notice how the public entry file belongs to Payments
but is exempt from the layer requirement. The `payments-entry` rule refers to the interface by name, so you can change its entry points in
one place.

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

For a local npm installation, add `"$schema": "./node_modules/daggerwing/dist/daggerwing.schema.json"` at the top level of `daggerwing.json`
to enable completion and structural validation. For a source build, copy `dist/daggerwing.schema.json` alongside your policy and use
`"$schema": "./daggerwing.schema.json"`. The CLI ignores this hint. Run `-validate` to check references and endpoint compatibility, then
`-inspect` to check the policy against the project.

## CLI reference

Run `-validate`, `-inspect` and `-check` from the directory containing `daggerwing.json`. Daggerwing reads only the policy in that
directory. Each command writes one JSON report to stdout by default. Metalmark's stderr stays separate.

### Show help

```sh
"$DAGGERWING" -help
```

Run `-help` on its own from any directory to see the available commands and exit codes in plain text.

### Validate a policy

```sh
"$DAGGERWING" -validate
```

Check the document for malformed JSON, duplicate keys, invalid field values, unknown references and impossible relationships. You can run
this command before the TypeScript configuration or any source files exist.

When validation fails, use the diagnostic's `path` to find the affected property. For example, `/constraints/0/interface` points to the
interface named by the first constraint.

### Inspect a TypeScript project

```sh
"$DAGGERWING" -inspect
```

Daggerwing validates the policy first. If validation succeeds, it loads the project's source inventory and maps each file to the
architecture. A completed inspection includes the following fields even when it finds mapping errors.

| Field             | What to look for                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `project`         | The TypeScript configuration used for the inspection.                                              |
| `summary`         | Source and governed file counts, including unassigned files, ambiguous owners and path collisions. |
| `files`           | Each file's scope, candidate owners, classifications and declaration IDs.                          |
| `components`      | The files assigned to each component, including an empty list for a planned component.             |
| `classifications` | Counts for each dimension, including missing, conflicting and undetermined values.                 |
| `interfaces`      | The owner and readiness of each public entry point.                                                |
| `selections`      | Definite and possible matches for each explicit source or destination selector.                    |
| `diagnostics`     | Mapping issues and original analyser diagnostics.                                                  |

For example, the `from` selector of `payments-entry` matches two elements in Commerce. One is `CancelOrder.ts` and the other is its
`cancelOrder` function. Only the file can originate an import. The count describes the selector before any relationship filter applies.

### Check mapping coverage

```sh
"$DAGGERWING" -inspect -strict
```

Use strict inspection in CI to catch gaps such as a policy that selects no files. If you also want every governed file to have an owner, set
`scope.unassigned` to `error`. Strict mode alone leaves the default warning in place.

An unknown owner can still prevent Daggerwing from deciding whether a layer is required. In that case strict inspection reports incomplete
coverage even if you have suppressed ownership warnings.

### Check architectural conformance

```sh
"$DAGGERWING" -check -human
"$DAGGERWING" -check
"$DAGGERWING" -check -strict
```

Use `-human` to read the results in your terminal. Omit it for JSON. You can combine it with `-strict`. A check validates the policy and
maps the project before evaluating the rules. A completed JSON check includes `project`, `results`, `findings` and `diagnostics`. Use the
constraint ID to connect each finding to its result and policy.

| Rule status      | Meaning                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `violated`       | At least one source occurrence or component cycle proves a violation.                                  |
| `indeterminate`  | Missing evidence could change the decision.                                                            |
| `not-applicable` | No eligible source matched, or a cycle rule selected fewer than two implemented components.            |
| `satisfied`      | The available static evidence satisfies the rule. A selected source can have no outgoing dependencies. |

Each result reports its severity and coverage. A violation with `error` severity fails the check. A `warning` remains visible and does not
fail the check on its own. Coverage can be `partial` even for a violated rule. For example, a direct import of a private file proves a
violation while a separate computed import leaves another destination unknown. Look at `unresolved` for the affected sites and `diagnostics`
for mapping or analysis problems. Complete coverage refers to the selected static evidence.

Repeated observations of the same dependency count once. When Metalmark reports different reasons at one import site,
Daggerwing evaluates each reason that could affect the rule. For example, `unknown-package` alone rules out a local import,
but a separate `unresolved-module` observation leaves a local target possible. A strict check that previously passed because
of record order can now exit 3. A guessed relative path remains unverified even when repeated.

For unresolved calls, `reason` explains why Metalmark recorded no local edge. `destination` describes what it could establish about the
callable. Daggerwing excludes verified `standard-library`, `node-builtin` and `external-dependency` calls from local dependency and cycle
uncertainty. Import rules still apply to the modules supplying those calls.

For a `dynamic` call Metalmark visited, Daggerwing considers the signature and all reported alternatives together. If they describe only
library contracts or only the declared contract of an injected callback or object member, runtime dispatch alone leaves coverage complete.
For example, calling a supplied callback adds no dependency on the component that provided it. Explicit calls, imports and type references
still count independently.

A `project-local` declaration can narrow the possible target to a file even when the callable has no graph node. When Metalmark identifies
an exhaustive set of implementations for an unresolved call, Daggerwing checks only those candidates for possible violations and cycles. A
partial list leaves other targets open. Relevant unresolved sites include the matching `implementation` evidence. Candidates alone never
establish a violation. Missing or mixed signatures, skipped scopes and unknown targets can still leave a rule indeterminate. JSON reports
retain the supporting `evidence` for relevant sites. See [Section 6.6](whitepaper.md#66-incomplete-evidence-and-result-precedence).

For local review, `-check` permits incomplete coverage. For CI, `-check -strict` also blocks on mapping gaps and partial rule coverage,
including partial coverage of warning rules. A confirmed error takes precedence over an uncertain outcome.

All constraints apply together. Dependencies must satisfy every applicable allowlist and avoid every prohibition. An empty allowlist
selection permits no destination within the rule's scope. Import filters apply to each occurrence separately. For a direct violation,
inspect the source and target alongside the one-based evidence locations. For a cycle, inspect the group's members, directed edges and
closed witness path. Each step includes a source location. The calls or imports that connect components can come from unrelated files.

### Exit codes

| Exit code | Status                  | Meaning                                                                      |
| --------- | ----------------------- | ---------------------------------------------------------------------------- |
| 0         | `success`               | The requested checks passed. Warnings and informational messages may remain. |
| 1         | `failed`                | A mapping error or an error-level architectural violation was found.         |
| 2         | `invalid-specification` | The policy is missing or invalid.                                            |
| 3         | `indeterminate`         | Strict inspection or checking found incomplete coverage.                     |
| 4         | `operational-error`     | Invalid arguments, an I/O error or an analysis failure prevented completion. |

## Troubleshooting

| Symptom               | What to check                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POLICY_NOT_FOUND`    | Run the command in the directory containing `daggerwing.json`. Daggerwing does not search parent directories. |
| `UNKNOWN_REFERENCE`   | Follow the diagnostic's `path` and check the spelling and case of the referenced ID.                          |
| `EMPTY_SCOPE`         | Check which files the TypeScript project includes, then check the policy's root-relative paths.               |
| `AMBIGUOUS_OWNER`     | Compare the components in `candidates`. Narrow an inclusion or add an exclusion to one component.             |
| `MISSING_ENTRY_POINT` | Check the exact filename and confirm the selected TypeScript project includes it.                             |
| `ANALYSIS_FAILED`     | Check the project configuration and read Metalmark's error output on stderr.                                  |

## Development

From the repository root, run `npm run typecheck` and `npm test`. Use `npm run test:watch` to rerun tests as you edit.

Run `npm run audit -- phase-i` and `npm run audit -- phase-ii` for the [acceptance suites](test/acceptance/README.md). Each builds a fresh
copy of the CLI and checks the corresponding criteria in the [technical whitepaper](whitepaper.md).

Run `npm run test:install` to pack the CLI, install the tarball in a temporary Commerce project and verify both a passing check and a
forbidden import. Packing checks the release version against the lockfile and whitepaper, then rebuilds the CLI and schema. The GitHub
Actions workflow runs tests only. Publishing is a separate manual step.

## Licence

[MIT](LICENSE)
