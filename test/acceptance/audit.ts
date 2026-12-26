import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cases } from "./cases.ts";
import { instrument, Lab, prepare } from "./harness.ts";

// Deliberately independent of registration. Update when changing the required cases.
const required = [10, 225, 9, 2, 4, 12, 3, 6, 2, 14, 9, 4, 33, 1, 3];

async function audit() {
	if (process.argv.length !== 3 || process.argv[2] !== "phase-i") {
		console.error("Usage: npm run audit -- phase-i");
		return 1;
	}
	let failed = false;
	for (const [i, count] of required.entries()) {
		const labels = cases.filter((c) => c.id === i + 1).map((c) => c.label);
		console.log("I." + (i + 1) + " (" + labels.length + ") " + labels.join(" | "));
		if (labels.length !== count || new Set(labels).size !== count) {
			console.error("FAIL I." + (i + 1) + " missing, unexpected or duplicate cases");
			failed = true;
		}
	}
	if (failed || cases.some((c) => !required[c.id - 1])) return 1;
	using temp = mkdtempDisposableSync(join(tmpdir(), "daggerwing-"));
	const build = prepare(temp.path);
	const cli = instrument(temp.path, build);
	const lab = new Lab(temp.path, cli);
	let passed = 0;
	for (const [i, count] of required.entries()) {
		const id = i + 1;
		if (id !== 14 && !existsSync(cli)) {
			console.error("FAIL I." + id + " missing dist/cli.js (" + count + " required cases blocked)");
			continue;
		}
		for (const c of cases.filter((c) => c.id === id)) {
			try {
				const before = lab.verified;
				await c.run(lab, build);
				if (lab.verified === before) throw new Error("Required case skipped");
				console.log("PASS I." + id, c.label);
				passed++;
			} catch (error) {
				console.error("FAIL I." + id, c.label, error);
			}
		}
	}
	console.log(passed + "/" + cases.length + " required cases passed");
	return passed === cases.length ? 0 : 1;
}
process.exitCode = await audit();
