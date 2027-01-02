import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { graph, type Row } from "../harness.ts";
import { projects } from "./compiler.ts";
import { dependency, inventory } from "./fixtures.ts";

const a = "tsconfig.json", b = "nested/tsconfig.json", c = "third/tsconfig.json";
const shared = "src/shared.ts", client = "frontend/page.ts", internal = "backend/internal.ts";
const all = { app: { include: ["**"] } };
const components = { frontend: { include: ["frontend/**"] }, backend: { include: ["backend/**"] } };
const assigned = (id: string) => ({ state: "assigned", candidates: [id] });
const overlap = () => ({ [a]: graph([shared]), [b]: graph(["../" + shared]) });

function imported(from: string, to: string, resolution = "typescript") {
	const data = inventory([from, to]);
	data.sourceFiles = [from];
	const edge = dependency(from, to);
	edge.evidence[0].import.resolution = resolution;
	return { ...data, edges: [edge] };
}

function counts(m: Row, unique: number, memberships: number, sharedFiles: number) {
	assert.equal(m.summary.sourceFiles, unique);
	assert.equal(m.summary.sourceMemberships, memberships);
	assert.equal(m.summary.sharedFiles, sharedFiles);
	assert.equal(m.files.length, unique);
	assert.equal(new Set(m.files.map((f: Row) => f.file)).size, unique);
	assert.equal(m.files.reduce((n: number, f: Row) => n + f.projects.length, 0), memberships);
	assert.equal(m.files.filter((f: Row) => f.projects.length > 1).length, sharedFiles);
}

function file(m: Row, path: string): Row {
	const matches = m.files.filter((f: Row) => f.file === path);
	assert.equal(matches.length, 1, path);
	return matches[0];
}

function members(m: Row, id: string, expected: string[]) {
	assert.deepEqual(m.members.get(id)?.toSorted(), expected.toSorted(), id);
}

function issues(m: Row, code: string): Row[] {
	return m.diagnostics.filter((d: Row) => d.code === code);
}

export async function bindings(build: string, base: string) {
	const { run } = await import(pathToFileURL(join(build, "dist/application.js")).href);
	const { inspect } = await import(pathToFileURL(join(build, "dist/mapping.js")).href);
	const root = join(base, "bindings");

	function collect(inputs: Record<string, Row>, overrides: Row = {}) {
		const projects = Object.keys(inputs);
		const bytes = Buffer.from(JSON.stringify({ version: 1, projects, components: all, constraints: [], ...overrides }));
		const result = run({ command: "inspect", root, bytes, strict: false, analyse(project: string) {
			return { ...structuredClone(inputs[project]), configPath: join(root, project) };
		} });
		assert.ok(result.analysis, result.output);
		assert.deepEqual(result.analysis.projects.map((p: Row) => [p.project, p.status]),
			projects.toSorted().map(project => [project, "success"]));
		return result;
	}

	// Adapt this boundary if the internal mapping shape changes. These checks do
	// not depend on version 2 rendering or on any conformance verdict.
	function map(inputs: Record<string, Row>, overrides?: Row): Row {
		const result = collect(inputs, overrides);
		const m = result.mapping;
		assert.ok(m, "Expected shared mapping after successful project collection");
		return {
			...m,
			local: (project: string) => m.projects.get(project),
			target(project: string, index = 0, site = 0) {
				const edge = inputs[project].edges[index];
				return m.projects.get(project).destination(edge.to, edge.evidence[site]);
			},
		};
	}

	await test("MP-09/10 control: collection preserves raw source identities and duplicate entries", () => {
		const inputs = { [a]: graph([shared, shared]), [b]: graph(["../" + shared]) };
		const { analysis } = collect(inputs);
		assert.deepEqual(analysis.projects.map((p: Row) => p.graph.sourceFiles), [["../" + shared], [shared, shared]]);
	});

	await test("MP-15/67 control: singleton mapping distinguishes a collision from clean membership", () => {
		const inputs = { [a]: graph([internal, "./" + internal]), [b]: graph(["../" + internal]) };
		const { analysis } = collect(inputs, { components });
		for (const { project, graph } of analysis.projects) {
			const diagnostics: Row[] = [];
			const local = inspect({ version: 1, components, constraints: [] }, root, project, graph, diagnostics);
			assert.equal(issues({ diagnostics }, "PATH_COLLISION").length, project === a ? 1 : 0);
			members(local, "backend", project === a ? [] : [internal]);
		}
	});

	await test("MP-85/86 control: the compiler gap rebases against the nested config", () => {
		for (const path of [internal, "backend/unrelated.ts"]) {
			const origin = { code: "TS6053", severity: "error", message: "File '../" + path + "' not found." };
			const { analysis } = collect({ [a]: imported(client, internal), [b]: graph([], { diagnostics: [origin] }) });
			const nested = analysis.projects.find((p: Row) => p.project === b);
			assert.deepEqual(nested.diagnostics.map((d: Row) => [d.origin, d.coverageGap]), [[origin, true]]);
			const local = inspect({ version: 1, components, constraints: [] }, root, b, nested.graph, []);
			assert.deepEqual([...local.gaps.missing], [path]);
		}
	});

	await test("MP-09/17 identical relative spellings under different configs stay disjoint", () => {
		const m = map({ [a]: inventory(["index.ts"]), [b]: inventory(["index.ts"]) });
		counts(m, 2, 2, 0);
		members(m, "app", ["index.ts", "nested/index.ts"]);
		assert.equal(m.local(a).bySource.get("index.ts").file, "index.ts");
		assert.equal(m.local(b).bySource.get("index.ts").file, "nested/index.ts");
	});

	await test("MP-10/34 real compiler inventories share three files without mixing component members", () => {
		const pair = projects(root);
		const left = "a/tsconfig.json", right = "b/tsconfig.json";
		const m = map({ [left]: pair.a.raw, [right]: pair.b.raw });
		counts(m, 7, 10, 3);
		members(m, "app", [...new Set([...pair.a.files, ...pair.b.files])]);
		members(m.local(left), "app", pair.a.files);
		members(m.local(right), "app", pair.b.files);
		assert.deepEqual(file(m, "shared.ts").ownership, assigned("app"));
	});

	await test("MP-10/14 node-less overlap deduplicates identical source IDs within a config", () => {
		const m = map({ ...overlap(), [a]: graph([shared, shared]) });
		counts(m, 1, 2, 1);
		assert.equal(m.summary.assignedFiles, 1);
		assert.deepEqual(file(m, shared).ownership, assigned("app"));
		assert.deepEqual(file(m, shared).projects.map((p: Row) => [p.project, p.identity, p.sourceIds]).sort(),
			[[a, "unique", [shared]], [b, "unique", ["../" + shared]]].sort());
		assert.deepEqual(issues(m, "PATH_COLLISION"), []);
	});

	await test("MP-11 one ambiguity for one shared path", () => {
		const m = map(overlap(), { components: { ...all, other: { include: ["src/**"] } } });
		assert.equal(m.summary.ambiguousFiles, 1);
		assert.deepEqual(file(m, shared).ownership, { state: "ambiguous", candidates: ["app", "other"] });
		assert.deepEqual(issues(m, "AMBIGUOUS_OWNER").map(d => [d.file, d.severity]), [[shared, "error"]]);
	});

	for (const unassigned of ["warning", "error", "ignore"]) {
		await test("MP-12 shared unassigned file " + unassigned, () => {
			const m = map(overlap(), { components, scope: { unassigned } });
			assert.equal(m.summary.unassignedFiles, 1);
			assert.deepEqual(file(m, shared).ownership, { state: "unassigned", candidates: [] });
			assert.deepEqual(issues(m, "UNASSIGNED_FILE").map(d => [d.file, d.severity]),
				unassigned === "ignore" ? [] : [[shared, unassigned]]);
		});
	}

	await test("MP-13 classify a shared file once per dimension after excluding a competing path", () => {
		const classifications = {
			layer: { values: { domain: { include: ["src/**"] } } },
			runtime: { values: { server: { include: ["**"] } } },
		};
		const m = map({ ...overlap(), [a]: graph([shared, "src/ignored.ts"]) }, {
			components: { ...all, competing: { include: ["src/ignored.ts"] } },
			scope: { exclude: ["src/ignored.ts"] }, classifications,
		});
		assert.equal(m.summary.governedFiles, 1);
		assert.deepEqual({ ...file(m, shared).classifications }, { layer: assigned("domain"), runtime: assigned("server") });
		assert.equal(file(m, "src/ignored.ts").ownership, null);
		assert.deepEqual(issues(m, "AMBIGUOUS_OWNER"), []);
		assert.deepEqual(m.classifications.map((d: Row) => [d.id, d.assigned, d.absent, d.missing, d.ambiguous, d.undetermined]).sort(),
			[["layer", 1, 0, 0, 0, 0], ["runtime", 1, 0, 0, 0, 0]]);
	});

	await test("MP-16 outside-root overlap remains visible under ** without acquiring an owner", () => {
		const outside = "../external.ts";
		const m = map({ [a]: { ...imported(client, outside), sourceFiles: [client, outside] }, [b]: graph(["../../external.ts"]) });
		counts(m, 2, 3, 1);
		assert.equal(file(m, outside).scope, "outside-root");
		assert.equal(file(m, outside).ownership, null);
		members(m, "app", [client]);
		assert.equal(m.target(a).file, outside);
		assert.equal(m.target(a).state, "outside-governance");
	});

	await test("MP-18 identical opaque target IDs resolve only in their originating graph", () => {
		function local(name: string) {
			const data = imported("page.ts", name);
			data.sourceFiles.push(name);
			data.nodes[1].id = "opaque";
			data.edges[0].to = "opaque";
			return data;
		}
		const m = map({ [a]: local("left.ts"), [b]: local("right.ts") });
		assert.equal(m.target(a).file, "left.ts");
		assert.equal(m.target(b).file, "nested/right.ts");
	});

	await test("MP-57 three overlapping inventories count paths, memberships and overlaps separately", () => {
		const paths = Array.from({ length: 3000 }, (_, i) => "src/" + i + ".ts");
		const nested = (files: string[]) => graph(files.map(f => "../" + f));
		const m = map({ [a]: graph(paths.slice(0, 2000)), [b]: nested(paths.slice(1000)), [c]: nested(paths.slice(1500, 2500)) });
		counts(m, 3000, 5000, 1500);
		assert.equal(file(m, paths[1500]).projects.length, 3);
		assert.equal(m.summary.assignedFiles, 3000);
		members(m, "app", paths);
	});

	for (const reverse of [false, true]) {
		await test("MP-15/67 local collision and independent clean import, reversed=" + reverse, () => {
			const ids = [internal, "./" + internal];
			const declarations = ids.map((file, i) => ({ id: "fn-" + i, file, name: "work", kind: "function" }));
			const collision = graph(reverse ? ids.toReversed() : ids, { nodes: reverse ? declarations.toReversed() : declarations });
			const clean = imported("../" + client, "../" + internal);
			clean.sourceFiles.push("../" + internal);
			const foreign = imported("../" + client, "../" + internal);
			// Reversing authored order alone would be undone by Policy sorting.
			const colliding = reverse ? "a.json" : a;
			const inputs = { [colliding]: collision, [b]: clean, [c]: foreign };
			const m = map(reverse ? { [c]: foreign, [b]: clean, [colliding]: collision } : inputs, { components });
			counts(m, 2, 4, 2);
			assert.equal(m.summary.collisionFiles, 1);
			assert.equal(m.summary.assignedFiles, 1);
			assert.deepEqual(issues(m, "PATH_COLLISION").map(d => [d.file, d.project, d.severity]), [[internal, colliding, "error"]]);
			const disputed = file(m, internal);
			assert.equal(disputed.ownership.state, "collision");
			const local = disputed.projects.find((p: Row) => p.project === colliding);
			assert.equal(local.identity, "collision");
			assert.deepEqual(local.sourceIds, ids.toSorted());
			for (const { id, file } of declarations) {
				const record = m.local(colliding).bySource.get(file);
				assert.deepEqual(record.declarations, [id]);
				assert.equal(record.ownership.state, "collision");
			}
			members(m, "backend", []);
			members(m.local(colliding), "backend", []);
			members(m.local(b), "backend", [internal]);
			assert.deepEqual(m.target(b).ownership, assigned("backend"));
			assert.notEqual(m.target(c).ownership?.state, "assigned");
			assert.equal(m.target(c).file, internal);
		});
	}

	await test("MP-61 borrow only the confirmed target binding from B", () => {
		const backend = graph(["../" + internal], {
			nodes: [{ id: "private", name: "secret", kind: "function", file: "../" + internal }],
		});
		const m = map({ [a]: imported(client, internal), [b]: backend }, {
			components, classifications: { layer: { values: { storage: { include: ["backend/**"] } } } },
		});
		counts(m, 2, 2, 0);
		assert.equal(m.target(a).state, "governed");
		assert.equal(m.target(a).file, internal);
		assert.deepEqual(m.target(a).ownership, assigned("backend"));
		assert.deepEqual(m.target(a).classifications.layer, assigned("storage"));
		assert.deepEqual(file(m, internal).projects.map((p: Row) => p.project), [b]);
		assert.deepEqual([...m.local(a).bySource.keys()], [client]);
		members(m.local(a), "backend", []);
		members(m.local(b), "backend", [internal]);
		assert.deepEqual(m.local(b).bySource.get("../" + internal).declarations, ["private"]);
		assert.deepEqual(m.local(a).bySource.get(client).declarations, []);
	});

	await test("MP-62 overlap alone cannot turn a guessed target into a confirmed destination", () => {
		const m = map({ [a]: imported(client, internal, "relative-path"), [b]: graph(["../" + internal]) }, { components });
		assert.equal(m.target(a), undefined);
		assert.deepEqual(file(m, internal).ownership, assigned("backend"));
		assert.equal(m.local(a).bySource.has(internal), false);
	});

	await test("MP-62 a guess stays unverified even when another site confirms the same target", () => {
		const data = imported(client, internal, "relative-path");
		data.edges[0].evidence.push({ ...dependency(client, internal).evidence[0], line: 2 });
		const m = map({ [a]: data, [b]: graph(["../" + internal]) }, { components });
		assert.equal(m.target(a, 0, 0), undefined);
		assert.deepEqual(m.target(a, 0, 1).ownership, assigned("backend"));
		members(m.local(a), "backend", []);
	});

	for (const governed of [false, true]) {
		await test("MP-75 package and declaration never alias an implementation, governed=" + governed, () => {
			const declaration = "dist/internal.d.ts";
			const data = imported(client, declaration);
			const pkg = { id: "pkg", name: "backend", kind: "package" };
			const edge = dependency(client, pkg.id);
			edge.evidence[0].import.specifier = pkg.name;
			const source = { ...data, nodes: [...data.nodes, pkg], edges: [...data.edges, edge] };
			const files = governed ? [internal, declaration] : [internal];
			const m = map({ [a]: source, [b]: graph(files.map(f => "../" + f)) }, {
				components: { ...components, types: { include: ["dist/**"] } },
			});
			assert.equal(m.target(a, 1), undefined);
			assert.equal(m.target(a).file, declaration);
			assert.equal(m.target(a).state, governed ? "governed" : "outside-governance");
			assert.deepEqual(m.target(a).ownership, governed ? assigned("types") : null);
			members(m.local(a), "backend", []);
			members(m.local(a), "types", []);
		});
	}

	for (const [label, missing, state] of [
		["MP-85 matching gap", internal, "undetermined"],
		["MP-86 unrelated gap", "backend/unrelated.ts", "outside-governance"],
		["unbounded inventory gap", null, "undetermined"],
	] as const) {
		await test(label + " attributes only the relevant project gap", () => {
			const origin = missing
				? { code: "TS6053", severity: "error", message: "File '../" + missing + "' not found." }
				: { code: "TS5083", severity: "error", message: "Cannot read base config." };
			const m = map({ [a]: imported(client, internal), [b]: graph([], { diagnostics: [origin] }) }, { components });
			const target = m.target(a);
			assert.equal(target.file, internal);
			assert.equal(target.state, state);
			assert.equal(target.ownership, null);
			assert.deepEqual(target.gapProjects, state === "undetermined" ? [b] : []);
			assert.deepEqual(m.files.map((f: Row) => f.file), [client]);
			assert.equal(m.local(b).gaps.unbounded, missing === null);
			assert.deepEqual([...m.local(b).gaps.missing], missing ? [missing] : []);
			members(m, "backend", []);
		});
	}
}
