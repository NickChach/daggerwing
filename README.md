# Daggerwing

Daggerwing maps a TypeScript project to the components, classifications and interfaces
in a local `daggerwing.json` policy. Phase I validates the policy and reports which
elements each selector matches. Relationship enforcement belongs to Phase II.
The [whitepaper](whitepaper.md) describes the language, reports and roadmap.

## Build and try Commerce

Use Linux with Node.js 26.15.1 or a later 26.x release. If you use nvm, run
`nvm use` from the repository root. Start with `npm ci` in a fresh checkout.

```sh
npm run build
cd test/acceptance/commerce
../../../dist/cli.js -validate
../../../dist/cli.js -inspect -strict
```

The [Commerce policy](test/acceptance/commerce/daggerwing.json) assigns one source
file to Orders and four to Payments. Its entry point should be bound. The package
selector for `node:crypto` is empty because the fixture does not import it.

## Run on your project

Run the built executable from the directory containing `daggerwing.json`. Use the
absolute path to `dist/cli.js` if the project is outside this checkout.

- `-validate` checks JSON integrity, structure, references and endpoint compatibility.
  It works before the TypeScript project exists.
- `-inspect` validates first, then runs the installed Metalmark CLI. The policy's
  `project` defaults to `./tsconfig.json`. Paths and patterns stay relative to
  the policy directory even when the TypeScript configuration is nested.
- `-inspect -strict` also blocks on gaps in mapping coverage.

Each invocation writes one JSON report to stdout. Exit codes are 0 for success,
1 for binding errors, 2 for an invalid or missing policy, 3 for strict coverage
failure and 4 for invalid usage or operational failure. Metalmark stderr stays
separate. Inspection buffers up to 256 MiB of subprocess output per stream.

The build generates `dist/daggerwing.schema.json` from the version 1 Zod schema.
Point your editor at that local file with the policy's optional `$schema` field.
The CLI ignores this hint. The editor cannot detect every document, reference
or project error. Run `-validate` and `-inspect` to check those.

## Development

From the repository root, run `npm run typecheck`, `npm test` and
`npm run audit -- phase-i`. The [acceptance suite](test/acceptance/README.md)
builds a fresh copy and tests each numbered criterion. Use `npm run test:watch`
for Vitest watch mode.
