import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

using temp = mkdtempDisposableSync(join(tmpdir(), "daggerwing-install-"));
const cwd = join(temp.path, "commerce");
cpSync(new URL("./commerce/", import.meta.url), cwd, { recursive: true });
writeFileSync(join(cwd, "package.json"), JSON.stringify({ name: "commerce", private: true }));

// Exercise prepack and npm's actual file selection before resolving a fresh dependency tree.
const [pack] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", temp.path], {
	encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
}));
const files = pack.files.map(file => file.path);
for (const path of ["LICENSE", "README.md", "whitepaper.md", "package.json", "dist/cli.js", "dist/daggerwing.schema.json"]) {
	assert.ok(files.includes(path), `Missing ${path}`);
}
for (const path of files) {
	assert.match(path, /^(LICENSE|README\.md|whitepaper\.md|package\.json|dist\/(daggerwing\.schema\.json|.+\.js))$/);
}
execFileSync("npm", ["install", "--no-save", "--no-audit", "--no-fund", join(temp.path, pack.filename)], {
	cwd, stdio: "inherit",
});

const installed = join(cwd, "node_modules/daggerwing");
const read = file => JSON.parse(readFileSync(join(installed, file), "utf8"));
const manifest = read("package.json");
assert.equal(manifest.version, pack.version);
assert.equal(manifest.publishConfig.tag, "preview");
assert.equal(manifest.private, false);
assert.ok(read("dist/daggerwing.schema.json").properties.components);

function run(args, expected = 0) {
	const result = spawnSync(join(cwd, "node_modules/.bin/daggerwing"), args, { cwd, encoding: "utf8", timeout: 60_000 });
	if (result.error) throw result.error;
	assert.equal(result.status, expected, result.stderr + result.stdout);
	return JSON.parse(result.stdout);
}

assert.equal(run(["-validate"]).status, "success");
const inspection = run(["-inspect", "-strict"]);
assert.equal(inspection.files.length, 5);
assert.ok(inspection.files.every(file => file.ownership.state === "assigned"));
const check = run(["-check", "-strict"]);
assert.equal(check.results.length, 4);
assert.ok(check.results.every(rule => rule.status === "satisfied" && rule.coverage === "complete"));

// Bypass the public entry point without changing the function being called.
const caller = join(cwd, "src/orders/CancelOrder.ts");
writeFileSync(caller, readFileSync(caller, "utf8").replace("../payments/index", "../payments/application/refund"));
const violation = run(["-check", "-strict"], 1);
assert.ok(violation.findings.some(f => f.constraint === "payments-entry" && f.status === "violated"));
console.log(`Verified ${pack.id} installation, schema, ownership, strict checks and entry point violation.`);
