import { chmodSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { policySchema } from "../dist/policy.js";

const schema = z.toJSONSchema(policySchema, { target: "draft-2020-12", io: "input", reused: "ref" });
writeFileSync("dist/daggerwing.schema.json", JSON.stringify(schema, null, 2) + "\n");
chmodSync("dist/cli.js", 0o755);
