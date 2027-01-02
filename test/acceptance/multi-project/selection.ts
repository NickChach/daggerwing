import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { graph, minimal, read, type Lab, type Row } from "../harness.ts";
import { examples } from "../policies.ts";

const nested = "app/tsconfig.json";
const single = { project: "./" + nested };
const plural = { projects: [single.project] };
const paths = ["z.json", "./app/tsconfig.json", "App/tsconfig.json"];
const invalidEntries = [
	null, 1, false, {}, [], "", "*.json", "a?.json", "/a.json", "C:/a.json", "a\\b",
	"../a", "a/../b", "a/./b", "././a", "a//b", "a/", "a\0b",
];

export async function selection(lab: Lab, build: string) {
	const { validate, policySchema } = await import(pathToFileURL(join(build, "dist/policy.js")).href);

	for (const [label, input, project] of [
		["MP-01 default", {}, "tsconfig.json"],
		["MP-02 singular", single, nested],
	] as const) {
		await test(label + " keeps the version 1 inspection and policy root", () => {
			const source = project === nested ? "../src/a.ts" : "src/a.ts";
			const r = lab.inspect({ ...minimal, ...input }, graph([source]), 0, true, { project });
			assert.equal(r.files[0].file, "src/a.ts");
			assert.deepEqual(r.files[0].ownership, { state: "assigned", candidates: ["app"] });
		});
	}

	for (const input of [{}, single, plural, { projects: paths }]) {
		await test("MP-07 validate without configs or analysis " + JSON.stringify(input), () => {
			const { r } = lab.run({ ...minimal, ...input });
			assert.deepEqual(r.diagnostics, []);
		});
	}

	// Only the Policy boundary can expose selection before analysis. Keep the
	// proposed internal shape here, independent of the eventual report serialiser.
	function selected(input: Row) {
		const diagnostics: Row[] = [];
		const result = validate(Buffer.from(JSON.stringify({ ...minimal, ...input })), diagnostics);
		assert.deepEqual(diagnostics, []);
		assert.ok(result.policy);
		assert.ok(result.selection, "Policy must supply normalised selection to Application");
		const { reportVersion, projects } = result.selection;
		return { reportVersion, projects: projects.map(({ project, pointer }: Row) => ({ project, pointer })) };
	}
	await test("MP-03 one project retains plural report selection", () => {
		assert.deepEqual(selected(plural), { reportVersion: 2, projects: [{ project: nested, pointer: "/projects/0" }] });
	});
	await test("MP-08 canonical paths retain case and authored indices in either order", () => {
		for (const projects of [paths, paths.toReversed()]) {
			const pointer = (authored: string) => "/projects/" + projects.indexOf(authored);
			assert.deepEqual(selected({ projects }), { reportVersion: 2, projects: [
				{ project: "App/tsconfig.json", pointer: pointer("App/tsconfig.json") },
				{ project: nested, pointer: pointer(single.project) },
				{ project: "z.json", pointer: pointer("z.json") },
			] });
		}
	});

	async function reject(label: string, input: Row, path: string, earlier?: string) {
		await test(label + " " + JSON.stringify(input), () => {
			const { r } = lab.run({ ...minimal, ...input }, { code: 2 });
			const error = r.diagnostics.find((d: Row) => d.severity === "error" && d.path === path);
			assert.ok(error, "expected " + path + " in " + JSON.stringify(r.diagnostics));
			assert.notEqual(error.code, "UNKNOWN_PROPERTY");
			if (earlier) assert.ok(JSON.stringify(error).includes(earlier), JSON.stringify(error));
		});
	}
	for (const project of [single.project, "other.json"]) {
		await reject("MP-04 conflicting forms", { project, ...plural }, "/projects");
	}
	for (const projects of [[], null, "tsconfig.json"]) await reject("MP-05 list", { projects }, "/projects");
	for (const entry of invalidEntries) await reject("MP-05 entry", { projects: [nested, entry] }, "/projects/1");
	for (const duplicate of ["tsconfig.json", "./tsconfig.json"]) {
		await reject("MP-06 duplicate", { projects: ["z.json", "tsconfig.json", "a.json", duplicate] },
			"/projects/3", "/projects/1");
	}

	// Run independently so incorrect validation diagnostics cannot skip the analyser guard.
	for (const command of ["-inspect", "-check"]) {
		for (const input of [{ ...single, ...plural }, { projects: [] }, { projects: [nested, "../bad"] },
			{ projects: [nested, single.project] }]) {
			await test("MP-59 " + command + " skips analysis " + JSON.stringify(input), () => {
				lab.run({ ...minimal, ...input }, { args: [command], code: 2 });
			});
		}
	}

	await test("generated editor schema and Zod retain legacy fixtures and enforce project selection", () => {
		const schema = read(join(build, "dist/daggerwing.schema.json"));
		assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
		const editor = z.fromJSONSchema(schema);
		const fixtures = [...examples];
		function add(input: Row, valid: boolean) {
			fixtures.push({ policy: { ...minimal, ...input }, valid, label: JSON.stringify(input) });
		}
		for (const input of [{}, single, plural, { projects: paths }]) add(input, true);
		add({ ...single, ...plural }, false);
		for (const projects of [[], null, nested]) add({ projects }, false);
		for (const entry of invalidEntries) add({ projects: [nested, entry] }, false);
		const differences = [];
		for (const { policy, label, valid } of fixtures) {
			const direct = policySchema.safeParse(policy).success;
			const generated = editor.safeParse(policy).success;
			if (direct !== valid || generated !== valid) differences.push({ label, valid, direct, generated });
		}
		assert.deepEqual(differences, []);
	});
}
