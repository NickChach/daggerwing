import { expect, test, vi } from "vitest";
import { run } from "../src/application.ts";
import { formatReport } from "../src/reporting.ts";
import type { Diagnostic } from "../src/model.ts";

test("inspection stops before analysis when policy references are invalid", () => {
	const analyse = vi.fn();
	const bytes = Buffer.from(JSON.stringify({
		version: 1,
		components: { app: { include: ["src/**"] } },
		constraints: [{ id: "cycle", type: "acyclic", components: ["unknown"] }],
	}));
	const result = run({ command: "inspect", root: "/workspace", strict: true, bytes, analyse });
	expect(analyse).not.toHaveBeenCalled();
	expect(result.status).toBe("invalid-specification");
	expect(JSON.parse(result.output).diagnostics).toContainEqual(expect.objectContaining({ stage: "semantics" }));
});

test("inspection accepts recorded evidence and returns a formatted report without a subprocess", () => {
	const bytes = Buffer.from(JSON.stringify({
		version: 1,
		project: "./tsconfig.json",
		components: { app: { include: ["src/**"] } },
		constraints: [],
	}));
	const analyse = vi.fn((project: string) => ({
		configPath: project,
		sourceFiles: ["src/app.ts"],
		nodes: [],
		edges: [],
	}));
	const result = run({ command: "inspect", root: "/workspace", strict: true, bytes, analyse });
	expect(analyse).toHaveBeenCalledExactlyOnceWith("tsconfig.json", []);
	expect(result.status).toBe("success");
	const report = JSON.parse(result.output);
	expect(report).toMatchObject({
		reportVersion: 1,
		status: result.status,
		components: [{ id: "app", files: ["src/app.ts"] }],
		summary: { assignedFiles: 1 },
		diagnostics: [],
	});
	expect(report).not.toHaveProperty("members");
});

test("report ordering leaves domain diagnostics unchanged", () => {
	const diagnostics: Diagnostic[] = [
		{ stage: "binding", code: "EMPTY_SCOPE", severity: "warning", message: "Empty scope" },
		{ stage: "analysis", code: "ANALYSER_DIAGNOSTIC", severity: "warning", message: "Incomplete evidence" },
	];
	const report = JSON.parse(formatReport("inspect", "indeterminate", 1, diagnostics));
	expect(report.diagnostics).toEqual([diagnostics[1], diagnostics[0]]);
	expect(diagnostics[0].stage).toBe("binding");
});

test("recorded paths use the supplied root for inventory, selectors and missing references", () => {
	const root = "/recorded/project";
	const bytes = Buffer.from(JSON.stringify({
		version: 1,
		project: "packages/tsconfig.json",
		scope: { include: ["src/**"] },
		components: { app: { include: ["src/**"] } },
		interfaces: { api: { component: "app", entryPoints: ["src/missing.ts"] } },
		constraints: [{
			id: "dependency",
			type: "forbid",
			from: { component: "app" },
			to: { file: "lib/dependency.ts" },
			relationships: ["IMPORTS"],
		}],
	}));
	const result = run({
		command: "inspect",
		root,
		strict: true,
		bytes,
		analyse: () => ({
			configPath: root + "/packages/tsconfig.json",
			sourceFiles: ["../src/app.ts"],
			nodes: [{ kind: "file", name: "dependency", id: "dependency", file: "../lib/dependency.ts" }],
			edges: [],
			diagnostics: [{
				code: "TS6053",
				message: "File './missing.ts' not found.",
				severity: "error",
				file: "../src/app.ts",
			}],
		}),
	});
	expect(result.status).toBe("indeterminate");
	const report = JSON.parse(result.output);
	expect(report.files).toMatchObject([{ file: "src/app.ts", ownership: { state: "assigned" } }]);
	expect(report.selections).toMatchObject([{ side: "from", matches: 1 }, { side: "to", matches: 1 }]);
	expect(report.interfaces[0].entryPoints).toEqual([{ file: "src/missing.ts", state: "undetermined" }]);
	expect(report.diagnostics[0]).toMatchObject({ file: "src/app.ts", coverageGap: true });
});

test("relative project configurations resolve against the explicit root", () => {
	const bytes = Buffer.from(JSON.stringify({
		version: 1,
		project: "packages/tsconfig.json",
		components: { app: { include: ["src/**"] } },
		constraints: [],
	}));
	const result = run({
		command: "inspect",
		root: "/recorded/project",
		strict: true,
		bytes,
		analyse: (configPath) => ({
			configPath,
			sourceFiles: ["/recorded/project/src/app.ts"],
			nodes: [],
			edges: [],
		}),
	});
	expect(result.status).toBe("success");
	expect(JSON.parse(result.output).components).toEqual([{ id: "app", files: ["src/app.ts"] }]);
});

test.each(["inspect", "check"] as const)("%s never silently falls back to one project for a list", (command) => {
	const analyse = vi.fn((configPath: string) => ({ configPath, sourceFiles: ["app.ts"], nodes: [], edges: [] }));
	const bytes = Buffer.from(JSON.stringify({
		version: 1,
		projects: ["./app/tsconfig.json"],
		components: { app: { include: ["src/**"] } },
		constraints: [],
	}));
	const result = run({ command, root: "/workspace", strict: true, bytes, analyse });
	expect(analyse.mock.calls.map(([project]) => project)).toEqual(["app/tsconfig.json"]);
	expect(result.analysis?.projects).toMatchObject([
		{ project: "app/tsconfig.json", pointer: "/projects/0", status: "success", graph: { sourceFiles: ["app.ts"] } },
	]);
	expect(result.status).toBe("operational-error");
	expect(JSON.parse(result.output).diagnostics).toMatchObject([
		{ stage: "analysis", code: "AGGREGATE_REPORT_UNAVAILABLE", path: "/projects" },
		{ stage: "binding", code: "UNASSIGNED_FILE", file: "app/app.ts", severity: "warning" },
	]);
});

test("project failures retain their authored pointers and do not leak into later diagnostics", () => {
	const bytes = Buffer.from(JSON.stringify({
		version: 1, projects: ["z.json", "./a.json", "b.json"],
		components: { app: { include: ["**"] } }, constraints: [],
	}));
	const result = run({
		command: "check", root: "/workspace", strict: false, bytes,
		analyse(project) {
			if (project === "a.json") throw new Error("failed start");
			if (project === "b.json") return undefined;
			return { configPath: project, sourceFiles: [], nodes: [], edges: [] };
		},
	});
	expect(result.analysis?.projects.map(p => p.status)).toEqual(["operational-error", "operational-error", "success"]);
	expect(result.analysis?.projects[2].diagnostics).toEqual([]);
	expect(JSON.parse(result.output).diagnostics).toMatchObject([
		{ project: "a.json", path: "/projects/1", code: "ANALYSIS_FAILED", message: "failed start" },
		{ project: "b.json", path: "/projects/2", code: "ANALYSIS_FAILED" },
	]);
});

test("failed projects leave unknown targets open without overriding scope or known membership", () => {
	const bytes = Buffer.from(JSON.stringify({
		version: 1, projects: ["a.json", "b.json"], scope: { exclude: ["vendor/**"] },
		components: { app: { include: ["**"] } }, constraints: [],
	}));
	const request = { command: "inspect", root: "/workspace", strict: true, bytes } as const;
	const result = run({
		...request,
		analyse(project) {
			if (project === "a.json") return undefined;
			return {
				configPath: project, sourceFiles: ["main.ts"], edges: [],
				nodes: ["main.ts", "missing.ts", "vendor/lib.ts"].map(file => ({ id: file, file, name: file, kind: "file" as const })),
			};
		},
	});
	const mapping = result.mapping!;
	expect(mapping.summary).toMatchObject({ coverage: "partial", sourceFiles: 1, sourceMemberships: 1 });
	expect([...mapping.projects.keys()]).toEqual(["b.json"]);
	const local = mapping.projects.get("b.json")!;
	const site = { file: "main.ts", line: 1, column: 1 };
	expect(local.destination("main.ts", site)).toMatchObject({ state: "governed", gapProjects: [] });
	expect(local.destination("missing.ts", site)).toMatchObject({ state: "undetermined", gapProjects: ["a.json"], ownership: null });
	expect(local.destination("vendor/lib.ts", site)).toMatchObject({ state: "outside-governance", gapProjects: [], ownership: null });
	expect(run({ ...request, analyse: () => undefined }).mapping).toBeUndefined();
});
