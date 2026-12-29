import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
assert.ok(version, "Missing package.json version");
assert.equal(lock.version, version, "package-lock.json version mismatch");
assert.equal(lock.packages[""].version, version, "Lockfile root package version mismatch");
const heading = read("whitepaper.md").match(/^\*\*Technical whitepaper · v(\S+) ·/m);
assert.equal(heading?.[1], version, "Whitepaper version mismatch");
