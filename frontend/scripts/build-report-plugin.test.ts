import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { type BuildReport, buildReportPath, buildReportPlugin, type ReportedChunk, toSourcePath } from "./build-report-plugin";

const FIXTURES_DIR = "src/demo/fixtures";
// The real path: Vite cannot build a project whose root is a symlink, and macOS's temp folder is one.
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gq-build-report-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Files = Record<string, string>;
let nextProject = 0;

/**
 * A small app with the shape of the real one: an entry that loads the demo code only behind a
 * build-time constant, and one lazy page.
 */
const APP: Files = {
  "index.html": '<!doctype html><div id="root"></div><script type="module" src="/src/main.ts"></script>',
  "src/config/env.ts": 'export const IS_DEMO = import.meta.env.VITE_DEMO_MODE === "1";',
  "src/app/title.ts": 'export const title = () => "GoodbyeQuest";',
  "src/features/chat/ChatPage.ts": 'import "./chat.css";\nexport const Component = () => "chat";',
  "src/features/chat/chat.css": ".chat{color:red}",
  "src/demo/start.ts": 'export const startDemo = () => "started";',
  "src/main.ts": `
    import { IS_DEMO } from "./config/env";
    import { title } from "./app/title";
    document.title = title();
    if (IS_DEMO) void import("./demo/start").then(({ startDemo }) => startDemo());
    void import("./features/chat/ChatPage").then(({ Component }) => Component());
  `,
};

function writeProject(files: Files): string {
  const project = path.join(root, `project-${nextProject++}`);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(project, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return project;
}

/** Runs a real production build of `project` with the plugin, as vite.config.ts does. */
async function buildApp(
  project: string,
  options: { demo?: boolean; vendorChunk?: { name: string; module: string } } = {},
): Promise<{ dist: string; report: BuildReport }> {
  const { vendorChunk } = options;
  await build({
    root: project,
    configFile: false,
    envFile: false,
    logLevel: "silent",
    plugins: [buildReportPlugin({ vendorChunks: vendorChunk === undefined ? [] : [vendorChunk.name] })],
    define: { "import.meta.env.VITE_DEMO_MODE": JSON.stringify(options.demo ? "1" : "") },
    build: {
      outDir: "dist",
      // Nothing is inlined, so an imported file always becomes an output file of its own.
      assetsInlineLimit: 0,
      rollupOptions: { output: { manualChunks: (id) => (vendorChunk !== undefined && id.endsWith(vendorChunk.module) ? vendorChunk.name : undefined) } },
    },
  });
  const dist = path.join(project, "dist");
  // Cast, not parsed: the plugin under test wrote this file, and the tests below are what check its shape.
  return { dist, report: JSON.parse(readFileSync(buildReportPath(dist), "utf8")) as BuildReport };
}

const chunksOf = (report: BuildReport) => report.files.filter((file): file is ReportedChunk => file.kind === "chunk");
const sourcesOf = (report: BuildReport) => report.files.flatMap((file) => file.sources);

function checkNoDemo(dist: string) {
  const result = spawnSync(process.execPath, ["scripts/check-no-demo.mjs", dist, FIXTURES_DIR], { encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

describe("toSourcePath", () => {
  it.each([
    ["a module in the project", "/repo/src/demo/start.ts", "src/demo/start.ts"],
    ["a dependency", "/repo/node_modules/msw/lib/index.mjs", "node_modules/msw/lib/index.mjs"],
    ["a module with a query", "/repo/src/demo/fixtures/terms.json?url", "src/demo/fixtures/terms.json?url"],
    ["a file wrapped by a plugin", "\0/repo/node_modules/msw/lib/index.js?commonjs-module", "node_modules/msw/lib/index.js?commonjs-module"],
    ["a file outside the project", "/node_modules/msw/lib/index.mjs", "../node_modules/msw/lib/index.mjs"],
    ["a virtual module", "\0vite/preload-helper.js", "vite/preload-helper.js"],
    ["a path that is already relative", "src/assets/logo.png", "src/assets/logo.png"],
  ])("reads %s", (_name, id, expected) => {
    expect(toSourcePath("/repo", id)).toBe(expected);
  });
});

describe("buildReportPlugin, on a real build", () => {
  it("writes the report beside the output folder, not into it", async () => {
    const project = writeProject(APP);
    const { dist } = await buildApp(project);

    expect(buildReportPath(dist)).toBe(path.join(project, ".build-report", "dist.json"));
    expect(readdirSync(dist).sort()).toEqual(["assets", "index.html"]);
  });

  it("records each chunk's modules, its role and what it imports", async () => {
    const { report } = await buildApp(writeProject(APP));
    const chunks = chunksOf(report);

    const entry = chunks.find((chunk) => chunk.isEntry);
    expect(entry).toMatchObject({ facadeModule: "index.html", isDynamicEntry: false });
    expect(entry?.sources).toEqual(expect.arrayContaining(["index.html", "src/main.ts", "src/app/title.ts"]));

    const page = chunks.find((chunk) => chunk.facadeModule === "src/features/chat/ChatPage.ts");
    expect(page).toMatchObject({ isEntry: false, isDynamicEntry: true });
    expect(page?.sources).toEqual(expect.arrayContaining(["src/features/chat/ChatPage.ts"]));
  });

  it("marks the named manual chunks as vendor chunks, and no other chunk", async () => {
    const { report } = await buildApp(writeProject(APP), { vendorChunk: { name: "shared", module: "src/app/title.ts" } });
    const chunks = chunksOf(report);
    expect(chunks.filter((chunk) => chunk.vendor).map((chunk) => chunk.name)).toEqual(["shared"]);
    expect(chunks.length).toBeGreaterThan(2);
  });

  it("records the stylesheets that load with each chunk", async () => {
    const { report } = await buildApp(writeProject(APP));
    const chunks = chunksOf(report);
    const page = chunks.find((chunk) => chunk.facadeModule === "src/features/chat/ChatPage.ts");
    expect(page?.css).toEqual([expect.stringMatching(/^assets\/ChatPage-.*\.css$/)]);
    expect(chunks.find((chunk) => chunk.isEntry)?.css).toEqual([]);
  });

  it("records the hash of every file as it is on disk", async () => {
    const { dist, report } = await buildApp(writeProject(APP));

    expect(report.files.map((file) => file.file)).toEqual(expect.arrayContaining(["index.html"]));
    for (const { file, sha256 } of report.files) {
      expect(createHash("sha256").update(readFileSync(path.join(dist, file))).digest("hex"), file).toBe(sha256);
    }
  });

  it("leaves out a module that tree-shaking removed, so the guarded demo import does not fail a production build", async () => {
    const { dist, report } = await buildApp(writeProject(APP));

    expect(sourcesOf(report).filter((source) => source.startsWith("src/demo/"))).toEqual([]);
    expect(checkNoDemo(dist)).toMatchObject({ status: 0 });
  });

  it("lists the demo code in a demo build, which check-no-demo then refuses", async () => {
    const { dist, report } = await buildApp(writeProject(APP), { demo: true });

    expect(sourcesOf(report)).toContain("src/demo/start.ts");
    const { status, output } = checkNoDemo(dist);
    expect(output).toContain("built from demo code or fixture data: src/demo/start.ts");
    expect(status).toBe(1);
  });

  it("removes the previous report when a build fails", async () => {
    const project = writeProject(APP);
    const { dist } = await buildApp(project);
    expect(existsSync(buildReportPath(dist))).toBe(true);

    writeFileSync(path.join(project, "src/main.ts"), 'import "./missing";');
    await expect(buildApp(project)).rejects.toThrow();
    expect(existsSync(buildReportPath(dist))).toBe(false);
  });
});

// Each of these builds passes typecheck and the bundle budgets, and its output contains no marker
// and no long fixture string. Only the bundled module list shows what went in.
describe("check-no-demo, on a real production build that leaked demo code", () => {
  it("fails when app code imports a test helper that re-exports demo code", async () => {
    const project = writeProject({
      ...APP,
      "src/demo/DemoAuthProvider.ts": 'export const DemoAuthProvider = () => ({ name: "Demo Student", token: "demo-token" });',
      "src/test/zz-helper.ts": 'export { DemoAuthProvider } from "../demo/DemoAuthProvider";',
      "src/app/title.ts": 'import { DemoAuthProvider } from "../test/zz-helper";\nexport const title = () => DemoAuthProvider().name;',
    });
    const { dist } = await buildApp(project);

    const { status, output } = checkNoDemo(dist);
    expect(output).toContain("built from demo code or fixture data: src/demo/DemoAuthProvider.ts");
    expect(status).toBe(1);
  });

  it("fails when app code imports a fixture that has only short values", async () => {
    const project = writeProject({
      ...APP,
      "src/demo/fixtures/authed/watchlist.json": '{"items":[{"id":7,"course_code":"CS 135","notify":true}]}',
      "src/api/hooks/terms.ts": 'import watchlist from "../../demo/fixtures/authed/watchlist.json";\nexport const watched = () => watchlist.items.length;',
      "src/features/chat/ChatPage.ts": 'import { watched } from "../../api/hooks/terms";\nexport const Component = () => watched();',
    });
    const { dist } = await buildApp(project);

    const { status, output } = checkNoDemo(dist);
    expect(output).toContain("built from demo code or fixture data: src/demo/fixtures/authed/watchlist.json");
    expect(status).toBe(1);
  });

  it("fails when app code links to a fixture file, which is copied into the build", async () => {
    const project = writeProject({
      ...APP,
      "src/demo/fixtures/public/terms.json": '{"terms":[{"term_code":"1271"}]}',
      "src/app/title.ts": 'import termsUrl from "../demo/fixtures/public/terms.json?url";\nexport const title = () => termsUrl;',
    });
    const { dist, report } = await buildApp(project);

    const copied = report.files.find((file) => file.kind === "asset" && file.file.endsWith(".json"));
    expect(copied?.sources).toEqual(["src/demo/fixtures/public/terms.json"]);
    const { status, output } = checkNoDemo(dist);
    expect(output).toContain(`${copied?.file}: built from demo code or fixture data: src/demo/fixtures/public/terms.json`);
    expect(status).toBe(1);
  });

  it("fails when app code imports MSW", async () => {
    const project = writeProject({
      ...APP,
      "node_modules/msw/package.json": '{"name":"msw","version":"0.0.0","type":"module","main":"index.js"}',
      "node_modules/msw/index.js": 'export const passthrough = () => "through";',
      "src/app/title.ts": 'import { passthrough } from "msw";\nexport const title = () => passthrough();',
    });
    const { dist } = await buildApp(project);

    const { status, output } = checkNoDemo(dist);
    expect(output).toContain("built from the MSW library: node_modules/msw/index.js");
    expect(status).toBe(1);
  });
});
