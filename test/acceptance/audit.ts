import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cases as phaseI } from "./cases.ts";
import { instrument, Lab, prepare } from "./harness.ts";

// Deliberately independent of registration. Update when changing the required cases.
const phaseICounts = [10, 225, 9, 2, 4, 27, 3, 6, 2, 14, 9, 4, 33, 1, 3];
const phaseIICounts = [4, 4, 2, 3, 22, 7];

async function audit() {
	const phase = process.argv[2];
	if (process.argv.length !== 3 || (phase !== "phase-i" && phase !== "phase-ii")) {
		console.error("Usage: npm run audit -- phase-i | phase-ii | multi-project [corrected | dag-3 | dag-4 | dag-5 | dag-6 | dag-7]");
		return 1;
	}
	const first = phase === "phase-i";
	const prefix = first ? "I." : "II.";
	const cases = first ? phaseI : (await import("./phase-ii.ts")).cases;
	const required = first ? phaseICounts : phaseIICounts;
	let failed = false;
	for (const [i, count] of required.entries()) {
		const labels = cases.filter((c) => c.id === i + 1).map((c) => c.label);
		console.log(prefix + (i + 1) + " (" + labels.length + ") " + labels.join(" | "));
		if (labels.length !== count || new Set(labels).size !== count) {
			console.error("FAIL " + prefix + (i + 1) + " missing, unexpected or duplicate cases");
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
		if (!(first && id === 14) && !existsSync(cli)) {
			console.error("FAIL " + prefix + id + " missing dist/cli.js (" + count + " required cases blocked)");
			continue;
		}
		for (const c of cases.filter((c) => c.id === id)) {
			try {
				const before = lab.verified;
				await c.run(lab, build);
				if (lab.verified === before) throw new Error("Required case skipped");
				console.log("PASS " + prefix + id, c.label);
				passed++;
			} catch (error) {
				console.error("FAIL " + prefix + id, c.label, error);
			}
		}
	}
	console.log(passed + "/" + cases.length + " required cases passed");
	return passed === cases.length ? 0 : 1;
}
if (process.argv[2] === "multi-project") {
	const { baseline } = await import("./multi-project/baseline.ts");
	await baseline(process.argv.slice(3));
} else process.exitCode = await audit();
