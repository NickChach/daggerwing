import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { z } from "zod";

test("the local Metalmark CLI supports graph analysis with unresolved references", () => {
	const executable = fileURLToPath(new URL("../node_modules/.bin/metalmark", import.meta.url));
	const help = execFileSync(executable, ["-graph", "-help"], { encoding: "utf8" });
	expect(help).toContain("-include-unresolved");
});

test("Zod can generate a Draft 2020-12 JSON Schema", () => {
	const schema = z.toJSONSchema(z.string(), { target: "draft-2020-12" });
	expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
});
