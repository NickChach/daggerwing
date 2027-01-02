import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { config, put, type Row } from "../harness.ts";

const shared = "shared.ts";
const alias = "@platform/storage";
const forward = "orders/send.ts";
const back = "payments/return.ts";
const orders = "orders/index.ts";
const payments = "payments/index.ts";

export function projects(root: string) {
	const sources = {
		[shared]: 'import { store } from "@platform/storage"; export { store };',
		[orders]: "export {};",
		[payments]: "export {};",
		[forward]: 'import "../payments/index";',
		[back]: 'import "../orders/index";',
		"a/storage.ts": "export const store = 1;",
		"b/storage.ts": "export const store = 2;",
	};
	for (const [file, text] of Object.entries(sources)) put(join(root, file), text);

	function analyse(name: string, entries: string[], expected: string[], imports: string[][]) {
		const project = join(root, name, "tsconfig.json");
		put(project, {
			compilerOptions: { ...config.compilerOptions, rootDir: "..", paths: { [alias]: ["./storage.ts"] } },
			files: entries.map(file => "../" + file),
		});
		const raw = JSON.parse(execFileSync(resolve("node_modules/.bin/metalmark"),
			["-graph", "-include-unresolved", "-project", project], { cwd: root, encoding: "utf8" }));
		assert.equal(raw.configPath, project);
		assert.deepEqual(raw.diagnostics ?? [], []);
		assert.deepEqual(raw.unresolved, []);
		const rebase = (file: string) => relative(root, resolve(dirname(project), file));
		const files: string[] = raw.sourceFiles.map(rebase).sort();
		assert.deepEqual(files, expected.toSorted());
		const nodes = new Map<string, Row>(raw.nodes.map((node: Row) => [node.id, node]));
		const resolutions: [string, string, string][] = raw.edges.filter((edge: Row) => edge.kind === "IMPORTS").flatMap((edge: Row) =>
			edge.evidence.map((site: Row) => {
				assert.equal(site.file, nodes.get(edge.from)?.file);
				assert.equal(site.import.resolution, "typescript");
				return [rebase(site.file), site.import.specifier, rebase(nodes.get(edge.to)!.file)];
			}));
		assert.deepEqual(resolutions.sort(), imports.toSorted());
		delete raw.configPath;
		return { files, raw, resolutions };
	}

	const common = [shared, orders, payments];
	const send = [forward, "../payments/index", payments];
	const receive = [back, "../orders/index", orders];
	const a = analyse("a", [shared, orders, forward], [...common, forward, "a/storage.ts"],
		[[shared, alias, "a/storage.ts"], send]);
	const b = analyse("b", [shared, payments, back], [...common, back, "b/storage.ts"],
		[[shared, alias, "b/storage.ts"], receive]);
	const memberships = [...a.files, ...b.files];
	assert.equal(memberships.length, 10);
	assert.equal(new Set(memberships).size, 7);
	assert.deepEqual(a.files.filter((file: string) => b.files.includes(file)), common.toSorted());

	// Add just the return source to A. The compiler must now observe both directions.
	const positive = analyse("a", [shared, orders, forward, back], [...common, forward, back, "a/storage.ts"],
		[[shared, alias, "a/storage.ts"], send, receive]);
	return { a, b, positive };
}
