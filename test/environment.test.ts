import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { z } from "zod";

test("standalone help works without a policy and invalid combinations still return JSON", () => {
	using dir = mkdtempDisposableSync(join(tmpdir(), "daggerwing-help-"));
	const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
	const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir.path, encoding: "utf8" });
	const help = run("-help");
	expect(help.status).toBe(0);
	expect(help.stdout).toContain("daggerwing -validate");
	expect(help.stdout).toContain("daggerwing -inspect -strict");
	expect(help.stdout).toContain("Exit codes:");
	for (const args of [["-help", "-inspect"], ["-validate", "-help"], ["-help", "-help"]]) {
		const result = run(...args);
		expect(result.status).toBe(4);
		expect(JSON.parse(result.stdout).diagnostics[0].code).toBe("INVALID_ARGUMENTS");
	}
});

test("the local Metalmark CLI supports graph analysis with unresolved references", () => {
	const executable = fileURLToPath(new URL("../node_modules/.bin/metalmark", import.meta.url));
	const help = execFileSync(executable, ["-graph", "-help"], { encoding: "utf8" });
	expect(help).toContain("-include-unresolved");
});

test("Zod can generate a Draft 2020-12 JSON Schema", () => {
	const schema = z.toJSONSchema(z.string(), { target: "draft-2020-12" });
	expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
});
