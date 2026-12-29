import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempDisposableSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

// Compile and generate the schema together so a failed build leaves the previous CLI usable.
using stage = mkdtempDisposableSync(".daggerwing-build-");
const output = join(stage.path, "dist");
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json", "--outDir", output], {
	stdio: "inherit",
});
const { policySchema } = await import(pathToFileURL(join(output, "policy.js")));
const schema = z.toJSONSchema(policySchema, { target: "draft-2020-12", io: "input", reused: "ref" });
writeFileSync(join(output, "daggerwing.schema.json"), JSON.stringify(schema, null, 2) + "\n");
chmodSync(join(output, "cli.js"), 0o755);

try {
	renameSync("dist", join(stage.path, "previous"));
} catch (error) {
	if (error.code !== "ENOENT") throw error;
}
renameSync(output, "dist");
