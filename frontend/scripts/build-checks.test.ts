import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type BuildReport, buildReportPath, type ReportedChunk } from "./build-report-plugin";

const FIXTURES_DIR = "src/demo/fixtures";
const root = mkdtempSync(path.join(tmpdir(), "gq-build-checks-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Files = Record<string, string>;
/** What the report says about a chunk, beyond its file and hash. Anything left out gets a default. */
type ChunkDetails = Partial<Omit<ReportedChunk, "kind" | "file" | "sha256">>;
let nextDist = 0;

function writeFiles(dir: string, files: Files): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

function describeFile(file: string, content: string, details: ChunkDetails, isChunk: boolean): BuildReport["files"][number] {
  const sha256 = createHash("sha256").update(content).digest("hex");
  if (!isChunk) return { kind: "asset", file, sha256, sources: details.sources ?? [] };
  return {
    kind: "chunk",
    file,
    sha256,
    name: path.basename(file, ".js"),
    isEntry: false,
    isDynamicEntry: false,
    facadeModule: null,
    imports: [],
    sources: [],
    css: [],
    vendor: false,
    ...details,
  };
}

/**
 * Writes a build the way `vite build` leaves one: `files` in a fresh output folder, and beside
 * it the report that describes them. Returns the output folder.
 *
 * A .js file is reported as a chunk, unless it is listed in `emittedScripts`: those are reported
 * as assets, the way Vite reports a web worker or a script that a plugin emitted whole.
 */
function makeBuild(files: Files, details: Record<string, ChunkDetails> = {}, emittedScripts: string[] = []): string {
  const dist = path.join(root, `dist-${nextDist++}`);
  writeFiles(dist, files);
  const report: BuildReport = {
    version: 1,
    files: Object.entries(files).map(([file, content]) =>
      describeFile(file, content, details[file] ?? {}, file.endsWith(".js") && !emittedScripts.includes(file)),
    ),
  };
  writeFiles(path.dirname(buildReportPath(dist)), { [path.basename(buildReportPath(dist))]: JSON.stringify(report) });
  return dist;
}

function run(script: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

/** Text that gzip cannot shrink, so the size on disk is about the size the budget sees. */
const incompressible = (bytes: number) => `/*${randomBytes(bytes).toString("base64")}*/`;

const CHECKS = [
  ["scripts/check-bundle.mjs", (dist: string) => run("scripts/check-bundle.mjs", dist)],
  ["scripts/check-no-demo.mjs", (dist: string) => run("scripts/check-no-demo.mjs", dist, FIXTURES_DIR)],
] as const;

describe.each(CHECKS)("%s and the build report", (_script, check) => {
  // The smallest build both checks pass: an entry, and the three pages check-bundle looks for.
  const page = (name: string) => ({ isDynamicEntry: true, facadeModule: `src/features/${name}Page.tsx` });
  const files = (): Files => ({
    "assets/index.js": "console.log('entry')",
    "assets/LandingPage.js": "console.log('landing')",
    "assets/ChatPage.js": "console.log('chat')",
    "assets/SchedulePage.js": "console.log('schedule')",
    "assets/index.css": "body{margin:0}",
  });
  const details = {
    "assets/index.js": { isEntry: true, sources: ["src/main.tsx"] },
    "assets/LandingPage.js": page("landing/Landing"),
    "assets/ChatPage.js": page("chat/Chat"),
    "assets/SchedulePage.js": page("schedule/Schedule"),
  };

  it("passes the build as it was written", () => {
    expect(check(makeBuild(files(), details)).status).toBe(0);
  });

  it("stops with exit code 2 when the folder has no report beside it", () => {
    const dist = makeBuild(files(), details);
    rmSync(buildReportPath(dist));
    const { status, output } = check(dist);
    expect(output).toContain("The build writes it, so run the build first.");
    expect(status).toBe(2);
  });

  it.each([
    ["is not JSON", "{", "is not valid JSON"],
    ["has another version", JSON.stringify({ version: 2, files: [] }), "is not a build report this script understands"],
    ["has a file without its sources", JSON.stringify({ version: 1, files: [{ kind: "asset", file: "a.css", sha256: "0" }] }), "is not a build report this script understands"],
  ])("stops with exit code 2 when the report %s", (_name, report, problem) => {
    const dist = makeBuild(files(), details);
    writeFileSync(buildReportPath(dist), report);
    const { status, output } = check(dist);
    expect(output).toContain(problem);
    expect(status).toBe(2);
  });

  it("stops with exit code 2 when a file changed after the build", () => {
    const dist = makeBuild(files(), details);
    writeFileSync(path.join(dist, "assets/index.js"), "console.log('edited')");
    const { status, output } = check(dist);
    expect(output).toContain("assets/index.js has changed");
    expect(status).toBe(2);
  });

  it("stops with exit code 2 when a reported file is gone", () => {
    const dist = makeBuild(files(), details);
    rmSync(path.join(dist, "assets/index.css"));
    const { status, output } = check(dist);
    expect(output).toContain("assets/index.css is missing");
    expect(status).toBe(2);
  });

  it("stops with exit code 2 when the folder holds a script the report does not describe", () => {
    const dist = makeBuild(files(), details);
    writeFiles(dist, { "assets/leftover.js": "console.log('from an older build')" });
    const { status, output } = check(dist);
    expect(output).toContain("assets/leftover.js is a script that is not in the report");
    expect(status).toBe(2);
  });

  it("accepts files that are not scripts and did not go through the bundler, like the icons", () => {
    const dist = makeBuild(files(), details);
    writeFiles(dist, { "logo.png": "not really a png", "robots.txt": "User-agent: *" });
    expect(check(dist).status).toBe(0);
  });
});

describe("scripts/check-bundle.mjs", () => {
  const LANDING = "src/features/landing/LandingPage.tsx";
  const CHAT = "src/features/chat/ChatPage.tsx";
  const SCHEDULE = "src/features/schedule/SchedulePage.tsx";

  const goodChunks = (): Record<string, ChunkDetails> => ({
    "assets/index.js": { isEntry: true, facadeModule: "index.html", imports: ["assets/react.js"], css: ["assets/index.css"] },
    "assets/react.js": { vendor: true },
    "assets/markdown.js": { vendor: true, imports: ["assets/react.js"] },
    "assets/LandingPage.js": { isDynamicEntry: true, facadeModule: LANDING, imports: ["assets/index.js"] },
    "assets/ChatPage.js": {
      isDynamicEntry: true,
      facadeModule: CHAT,
      imports: ["assets/index.js", "assets/markdown.js"],
    },
    "assets/SchedulePage.js": { isDynamicEntry: true, facadeModule: SCHEDULE, imports: ["assets/index.js"] },
  });

  const goodFiles = (): Files => ({
    "assets/index.js": "console.log('entry')",
    "assets/react.js": "console.log('react')",
    "assets/markdown.js": "console.log('markdown')",
    "assets/LandingPage.js": "console.log('landing')",
    "assets/ChatPage.js": "console.log('chat')",
    "assets/SchedulePage.js": "console.log('schedule')",
    "assets/index.css": "body{margin:0}",
  });

  const check = (chunks: Record<string, ChunkDetails>, files: Files) =>
    run("scripts/check-bundle.mjs", makeBuild(files, chunks));

  it("passes a build that is within every budget", () => {
    const { status, output } = check(goodChunks(), goodFiles());
    expect(output).not.toContain("FAIL");
    expect(output).toContain("ok    markdown chunk assets/markdown.js");
    expect(status).toBe(0);
  });

  it.each([
    ["the first load of / is over 120 kB", "assets/react.js", 125_000, "first load of / (entry + landing)"],
    ["a page chunk is over 60 kB", "assets/SchedulePage.js", 65_000, "chunk assets/SchedulePage.js"],
    ["the markdown chunk is over 55 kB", "assets/markdown.js", 58_000, "markdown chunk assets/markdown.js"],
    ["the first load's CSS is over 20 kB", "assets/index.css", 22_000, "CSS of the first load of / (entry + landing)"],
  ])("fails when %s", (_name, file, bytes, label) => {
    const { status, output } = check(goodChunks(), { ...goodFiles(), [file]: incompressible(bytes) });
    expect(output).toContain(`FAIL  ${label}`);
    expect(status).toBe(1);
  });

  it("counts a page's own stylesheet with the entry's", () => {
    const chunks = goodChunks();
    chunks["assets/ChatPage.js"] = { ...chunks["assets/ChatPage.js"], css: ["assets/ChatPage.css"] };
    const files = { ...goodFiles(), "assets/index.css": incompressible(12_000), "assets/ChatPage.css": incompressible(9_000) };
    const { status, output } = check(chunks, files);
    expect(output).toContain(`FAIL  CSS of ${CHAT} (entry + page)`);
    expect(output).toContain("ok    CSS of the first load of / (entry + landing)");
    expect(status).toBe(1);
  });

  it("leaves out of the first load the stylesheet of a part the landing loads later", () => {
    const chunks = goodChunks();
    chunks["assets/LandingPage.js"] = { ...chunks["assets/LandingPage.js"], css: ["assets/LandingPage.css"] };
    chunks["assets/Deferred.js"] = {
      isDynamicEntry: true,
      facadeModule: "src/features/landing/sections/Deferred.tsx",
      imports: ["assets/LandingPage.js"],
      css: ["assets/Deferred.css"],
    };
    const files = {
      ...goodFiles(),
      "assets/index.css": incompressible(12_000),
      "assets/LandingPage.css": incompressible(4_000),
      "assets/Deferred.js": "console.log('deferred')",
      "assets/Deferred.css": incompressible(9_000),
    };
    const { status, output } = check(chunks, files);
    expect(output).toMatch(/ok {4}CSS of the first load of \/ \(entry \+ landing\): 1[67]\.\d kB/);
    expect(output).not.toContain("FAIL");
    expect(status).toBe(0);
  });

  it("fails when all JavaScript together is over 480 kB although each chunk is within budget", () => {
    const chunks = goodChunks();
    const files = goodFiles();
    for (let page = 0; page < 10; page++) {
      const file = `assets/Page${page}.js`;
      chunks[file] = { isDynamicEntry: true, facadeModule: `src/features/extra/Page${page}.tsx` };
      files[file] = incompressible(50_000);
    }
    const { status, output } = check(chunks, files);
    expect(output).toContain("FAIL  all JavaScript");
    expect(output).not.toContain("FAIL  chunk");
    expect(status).toBe(1);
  });

  it("passes all JavaScript together at 468 kB, under the 480 kB ruling", () => {
    const chunks = goodChunks();
    const files = goodFiles();
    for (let page = 0; page < 9; page++) {
      const file = `assets/Page${page}.js`;
      chunks[file] = { isDynamicEntry: true, facadeModule: `src/features/extra/Page${page}.tsx` };
      files[file] = incompressible(52_000);
    }
    const { status, output } = check(chunks, files);
    expect(output).toMatch(/ok {4}all JavaScript: 4[67]\d\.\d kB of 480\.0 kB/);
    expect(status).toBe(0);
  });

  /** A build whose entry sheet and three page sheets have these sizes, in bytes before gzip. */
  const withSheets = (entry: number, page: number) => {
    const chunks = goodChunks();
    chunks["assets/LandingPage.js"] = { ...chunks["assets/LandingPage.js"], css: ["assets/LandingPage.css"] };
    chunks["assets/ChatPage.js"] = { ...chunks["assets/ChatPage.js"], css: ["assets/ChatPage.css"] };
    chunks["assets/SchedulePage.js"] = { ...chunks["assets/SchedulePage.js"], css: ["assets/SchedulePage.css"] };
    const files = {
      ...goodFiles(),
      "assets/index.css": incompressible(entry),
      "assets/LandingPage.css": incompressible(page),
      "assets/ChatPage.css": incompressible(page),
      "assets/SchedulePage.css": incompressible(page),
    };
    return check(chunks, files);
  };

  it("fails when all CSS together is over 34 kB although each first paint is within budget", () => {
    const { status, output } = withSheets(10_000, 9_000);
    expect(output).toContain("FAIL  all CSS together, including sheets that load after a first paint");
    expect(output).toContain(`ok    CSS of ${CHAT} (entry + page)`);
    expect(output).toContain(`ok    CSS of ${SCHEDULE} (entry + page)`);
    expect(status).toBe(1);
  });

  it("passes all CSS together at 33 kB, under the 34 kB ruling", () => {
    const { status, output } = withSheets(9_000, 8_000);
    expect(output).toMatch(/ok {4}all CSS together, including sheets that load after a first paint: 3[23]\.\d kB of 34\.0 kB/);
    expect(status).toBe(0);
  });

  it("measures the first paint of a page whose chunk has no facade", () => {
    const chunks = goodChunks();
    chunks["assets/SchedulePage.js"] = {
      isDynamicEntry: true,
      facadeModule: null,
      sources: [SCHEDULE, "src/features/schedule/ai/ScheduleAi.tsx"],
      imports: ["assets/index.js"],
      css: ["assets/SchedulePage.css"],
    };
    const files = { ...goodFiles(), "assets/index.css": incompressible(12_000), "assets/SchedulePage.css": incompressible(9_000) };
    const { status, output } = check(chunks, files);
    expect(output).toContain(`FAIL  CSS of ${SCHEDULE} (entry + page)`);
    expect(status).toBe(1);
  });

  it("fails when the landing page pulls in the chat page (G-28)", () => {
    const chunks = goodChunks();
    chunks["assets/LandingPage.js"] = {
      ...chunks["assets/LandingPage.js"],
      imports: ["assets/index.js", "assets/ChatPage.js"],
    };
    const { status, output } = check(chunks, goodFiles());
    expect(output).toContain(`FAIL  first load of / leaves out ${CHAT}`);
    expect(output).toContain("FAIL  first load of / leaves out assets/markdown.js");
    expect(status).toBe(1);
  });

  it("passes vendor chunks that import each other", () => {
    const { output } = check(goodChunks(), goodFiles());
    expect(output).toContain("ok    vendor chunk assets/markdown.js imports only vendor chunks");
    expect(output).toContain("ok    vendor chunk assets/react.js imports only vendor chunks");
  });

  it("fails when a vendor chunk imports an app chunk, as Rollup's CommonJS helper in an app chunk made react do", () => {
    const chunks = goodChunks();
    chunks["assets/useMediaQuery.js"] = { sources: ["commonjsHelpers.js", "src/lib/hooks/useMediaQuery.ts"], imports: ["assets/react.js"] };
    chunks["assets/react.js"] = { vendor: true, imports: ["assets/useMediaQuery.js"] };
    const { status, output } = check(chunks, { ...goodFiles(), "assets/useMediaQuery.js": "console.log('hook')" });
    expect(output).toContain("FAIL  vendor chunk assets/react.js imports only vendor chunks: it imports assets/useMediaQuery.js");
    expect(status).toBe(1);
  });

  it("fails when the schedule page stops being a lazy chunk", () => {
    const chunks = goodChunks();
    // What Rollup reports once something imports the page statically: its module is merged into
    // the importer's chunk and no chunk stands for the page any more.
    chunks["assets/SchedulePage.js"] = { name: "shared" };
    const { status, output } = check(chunks, goodFiles());
    expect(output).toContain(`FAIL  first load of / leaves out ${SCHEDULE}: the page is no longer a lazy chunk of its own`);
    expect(status).toBe(1);
  });

  it("finds a lazy page whose chunk has no facade, as Rollup leaves a page that lazy-loads a part of itself", () => {
    const chunks = goodChunks();
    chunks["assets/LandingPage.js"] = {
      isDynamicEntry: true,
      facadeModule: null,
      sources: [LANDING, "src/features/landing/sections/Hero.tsx"],
      imports: ["assets/index.js"],
    };
    chunks["assets/Deferred.js"] = { isDynamicEntry: true, facadeModule: "src/features/landing/sections/Deferred.tsx", imports: ["assets/LandingPage.js"] };
    const { status, output } = check(chunks, { ...goodFiles(), "assets/Deferred.js": "console.log('deferred')" });
    expect(output).not.toContain("FAIL");
    expect(status).toBe(0);
  });

  it("does not take another page's chunk for a page merged into it", () => {
    const chunks = goodChunks();
    chunks["assets/ChatPage.js"] = { ...chunks["assets/ChatPage.js"], sources: [CHAT, SCHEDULE] };
    chunks["assets/SchedulePage.js"] = { name: "shared" };
    const { status, output } = check(chunks, goodFiles());
    expect(output).toContain(`FAIL  first load of / leaves out ${SCHEDULE}: the page is no longer a lazy chunk of its own`);
    expect(status).toBe(1);
  });

  it("stops with exit code 2 when the folder is not a build it can measure", () => {
    expect(run("scripts/check-bundle.mjs").status).toBe(2);
    expect(run("scripts/check-bundle.mjs", path.join(root, "missing")).status).toBe(2);

    const noLanding = goodChunks();
    noLanding["assets/LandingPage.js"] = {};
    expect(check(noLanding, goodFiles()).status).toBe(2);

    const twoEntries = goodChunks();
    twoEntries["assets/react.js"] = { isEntry: true };
    expect(check(twoEntries, goodFiles()).status).toBe(2);
  });
});

describe("scripts/check-no-demo.mjs", () => {
  const ENTRY = "assets/index.js";
  const cleanFiles = (): Files => ({
    "index.html": '<!doctype html><div id="root"></div><script type="module" src="/assets/index.js"></script>',
    [ENTRY]: 'const answers=["GoodbyeQuest","Winter 2027"];console.log(answers)',
    "assets/index.css": "body{margin:0}",
  });
  /** Bundled modules that are allowed, including paths that only look like the forbidden ones. */
  const cleanSources = [
    "src/main.tsx",
    "src/api/hooks/terms.ts",
    "src/features/landing/sections/demo.tsx",
    "src/features/chat/test/helpers.ts",
    "src/lib/contest.ts",
    "src/components/gallery.tsx",
    "node_modules/some-lib/src/demo/index.js",
    "node_modules/mswx/index.js",
    "vite/preload-helper.js",
  ];

  const check = (files: Files, sources: Record<string, string[]> = {}) =>
    run(
      "scripts/check-no-demo.mjs",
      makeBuild(
        files,
        Object.fromEntries(
          Object.keys(files).map((file) => [file, { sources: [...(file === ENTRY ? cleanSources : []), ...(sources[file] ?? [])] }]),
        ),
      ),
      FIXTURES_DIR,
    );

  /** A long string that exists only in the fixture data. */
  function fixtureSentence(): string {
    const detail: unknown = JSON.parse(readFileSync(path.join(FIXTURES_DIR, "course-detail-cs135.json"), "utf8"));
    const strings: string[] = [];
    const collect = (value: unknown) => {
      if (typeof value === "string") strings.push(value);
      else if (typeof value === "object" && value !== null) Object.values(value).forEach(collect);
    };
    collect(detail);
    const sentence = strings.filter((text) => /^[\w ,.]+$/.test(text)).sort((a, b) => b.length - a.length)[0];
    if (sentence === undefined || sentence.length < 40) throw new Error("The fixture has no long plain sentence to plant.");
    return sentence;
  }

  it("passes a build with no demo content", () => {
    const { status, output } = check(cleanFiles());
    expect(output).toContain(`is clean (checked ${cleanSources.length} bundled modules`);
    expect(status).toBe(0);
  });

  // The files in these builds contain nothing that gives them away: only the report does.
  describe("by the modules that were bundled", () => {
    it.each([
      ["a demo module", "src/demo/DemoAuthProvider.tsx", "demo code or fixture data"],
      ["a fixture with only short values", "src/demo/fixtures/authed/watchlist.json", "demo code or fixture data"],
      ["a fixture imported as a URL", "src/demo/fixtures/public/terms.json?url", "demo code or fixture data"],
      ["a test helper", "src/test/render.tsx", "test code"],
      ["a test file", "src/features/chat/ChatPage.test.tsx", "test code"],
      ["a helper from a testing/ folder", "src/auth/testing/fakeAuth.tsx", "test code"],
      ["the data layer's testing.tsx", "src/api/testing.tsx", "test code"],
      ["the gallery", "src/components/gallery/GalleryPage.tsx", "the dev-only gallery"],
      ["MSW", "node_modules/msw/lib/core/index.mjs", "the MSW library"],
      ["MSW wrapped by the CommonJS plugin", "node_modules/msw/lib/index.js?commonjs-module", "the MSW library"],
      ["an MSW dependency hoisted above the project", "../node_modules/@mswjs/interceptors/lib/browser/index.mjs", "the MSW library"],
    ])("fails a build that bundled %s", (_name, source, label) => {
      const { status, output } = check(cleanFiles(), { "assets/index.js": [source] });
      expect(output).toContain(`assets/index.js: built from ${label}: ${source}`);
      expect(status).toBe(1);
    });

    it("fails a build that copied a fixture in as an asset", () => {
      const files = { ...cleanFiles(), "assets/terms.json": '{"a":1}' };
      const { status, output } = check(files, { "assets/terms.json": ["src/demo/fixtures/public/terms.json"] });
      expect(output).toContain("assets/terms.json: built from demo code or fixture data: src/demo/fixtures/public/terms.json");
      expect(status).toBe(1);
    });

    it("fails a build with a script that has no module list, such as a web worker", () => {
      const files = { ...cleanFiles(), "assets/worker.js": "self.onmessage=()=>{}" };
      const dist = makeBuild(files, { [ENTRY]: { sources: cleanSources } }, ["assets/worker.js"]);
      const { status, output } = run("scripts/check-no-demo.mjs", dist, FIXTURES_DIR);
      expect(output).toContain("assets/worker.js: a script with no module list");
      expect(status).toBe(1);
    });

    it("names the first few modules and counts the rest", () => {
      const sources = ["a", "b", "c", "d", "e"].map((name) => `node_modules/msw/lib/${name}.mjs`);
      const { output } = check(cleanFiles(), { "assets/index.js": sources });
      expect(output).toContain("lib/a.mjs, node_modules/msw/lib/b.mjs, node_modules/msw/lib/c.mjs and 2 more");
    });

    it("stops with exit code 2 when the report has no module under src/ to recognise paths by", () => {
      const dist = makeBuild(cleanFiles(), { "assets/index.js": { sources: ["/abs/project/src/demo/start.ts"] } });
      const { status, output } = run("scripts/check-no-demo.mjs", dist, FIXTURES_DIR);
      expect(output).toContain("names no module under src/");
      expect(status).toBe(2);
    });
  });

  describe("by what the files contain", () => {
    it.each([
      ["a fixture file copied as it is", { "data/terms.json": readFileSync(path.join(FIXTURES_DIR, "public/terms.json"), "utf8") }, "data/terms.json: a copy of the fixture file public/terms.json"],
      ["a fixture file copied under another name", { "seats.bin": readFileSync(path.join(FIXTURES_DIR, "course-seats-cs135.json"), "utf8") }, "seats.bin: a copy of the fixture file course-seats-cs135.json"],
      ["the mock service worker file", { "mockServiceWorker.js": "// worker" }, "the mock service worker file"],
      ["the worker in a subfolder", { "assets/mockServiceWorker.js": "// worker" }, "the mock service worker file"],
      ["the demo flag", { "assets/index.js": "window.__GQ_DEMO__=!0" }, "__GQ_DEMO__"],
      ["MSW's runtime", { "assets/index.js": 'console.warn("[MSW] Warning: intercepted a request")' }, "MSW runtime"],
      ["an msw import", { "assets/index.js": 'import{setupWorker}from"msw/browser"' }, "msw package specifier"],
      ["a demo module in a source map", { "assets/index.js.map": '{"sources":["../../src/demo/start.ts"]}' }, "a src/demo/ module"],
      ["the gallery in a source map", { "assets/index.js.map": '{"sources":["../../src/components/gallery/GalleryPage.tsx"]}' }, "the dev-only gallery"],
    ])("fails a build that contains %s", (_name, extra, finding) => {
      const { status, output } = check({ ...cleanFiles(), ...extra });
      expect(output).toContain(finding);
      expect(status).toBe(1);
    });

    it("fails a build that contains fixture data", () => {
      const { status, output } = check({ ...cleanFiles(), "assets/chunk.js": `const d=${JSON.stringify(fixtureSentence())}` });
      expect(output).toContain("assets/chunk.js: fixture data from course-detail-cs135.json");
      expect(status).toBe(1);
    });

    it("does not mistake ordinary identifiers for MSW", () => {
      const { status } = check({ ...cleanFiles(), "assets/index.js": "const msw=1,mswCount=2;export{msw as m,mswCount}" });
      expect(status).toBe(0);
    });
  });

  it("stops with exit code 2 when it cannot run the check", () => {
    expect(run("scripts/check-no-demo.mjs").status).toBe(2);
    expect(run("scripts/check-no-demo.mjs", path.join(root, "missing"), FIXTURES_DIR).status).toBe(2);
    expect(run("scripts/check-no-demo.mjs", makeBuild(cleanFiles()), path.join(root, "missing")).status).toBe(2);
  });
});
