// Bundle budgets for a production build (map 5.13, checklist G-28).
// Usage: node scripts/check-bundle.mjs <dist>
// Exit code: 0 within budget, 1 over budget, 2 the folder is not a usable build.
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { readBuildReport } from "./lib/build-report.mjs";
import { listFiles } from "./lib/dist-files.mjs";

const KB = 1000;

/** Gzip sizes in bytes. */
const BUDGETS = {
  firstLoad: 120 * KB,
  markdown: 55 * KB,
  chunk: 60 * KB,
  // Lead ruling A of 2026-11-26 (replaces decision 11's 400 kB, itself up from the map's 300): with
  // every page built the app is about 455 kB, the AI kit and the markdown chunk loading only with the
  // chat and the schedule assistant. Not to be raised again; first load and chunks are unchanged.
  totalJs: 480 * KB,
  // The map's "CSS 20 kB", read as the stylesheets a page needs for its first paint: the entry's,
  // plus those of the page and of everything it imports statically. A part that a page loads later
  // (the landing's chapters) brings its sheet with it, as its script is left out of the first load.
  css: 20 * KB,
  // Every stylesheet together, including those loaded later. Lead ruling A of 2026-11-26 (replaces
  // decision 7's 28 kB): every page's sheet is about 32 kB. Not to be raised again.
  totalCss: 34 * KB,
};

const LANDING_PAGE = "src/features/landing/LandingPage.tsx";
/** A route's page module (map 5.9): one per folder under src/features/, named after the page. */
const PAGE_MODULE = /^src\/features\/[^/]+\/\w+Page\.tsx$/;
const MARKDOWN_CHUNK = "markdown";
/** Pages that the first load of "/" must not download (G-28). Each has to stay a lazy chunk of its own. */
const DEFERRED_PAGES = ["src/features/chat/ChatPage.tsx", "src/features/schedule/SchedulePage.tsx"];

function fail(message) {
  console.error(`check-bundle: ${message}`);
  process.exit(2);
}

function formatKb(bytes) {
  return `${(bytes / KB).toFixed(1)} kB`;
}

/** The chunk's file plus the files of everything it imports statically. */
function staticClosure(chunksByFile, startFile) {
  const seen = new Set([startFile]);
  const queue = [startFile];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    for (const imported of chunksByFile.get(file)?.imports ?? []) {
      if (!seen.has(imported)) {
        seen.add(imported);
        queue.push(imported);
      }
    }
  }
  return seen;
}

const distDir = process.argv[2];
if (!distDir) fail("usage: node scripts/check-bundle.mjs <dist>");

const build = readBuildReport(distDir);
if (!build.ok) fail(build.problem);

const chunks = build.report.files.filter((file) => file.kind === "chunk");
const chunksByFile = new Map(chunks.map((chunk) => [chunk.file, chunk]));
/**
 * The chunk that stands for a module: a lazy page has one, a module merged into another chunk has
 * none. Rollup leaves a lazy page's chunk without a facade when the chunk also holds modules the
 * page's own lazy parts import, so such a chunk is found by the modules it holds.
 */
const chunkFor = (module) =>
  chunks.find((chunk) => chunk.facadeModule === module) ??
  chunks.find((chunk) => chunk.isDynamicEntry && chunk.facadeModule === null && chunk.sources.includes(module));

const entries = chunks.filter((chunk) => chunk.isEntry);
if (entries.length !== 1) fail(`expected exactly one entry chunk in the build, found ${entries.length}.`);
const landing = chunkFor(LANDING_PAGE);
if (!landing) fail(`${LANDING_PAGE} is not a chunk of its own, so the first load cannot be measured.`);

const gzipSizes = new Map(
  listFiles(distDir)
    .filter((file) => file.endsWith(".js") || file.endsWith(".css"))
    .map((file) => [file, gzipSync(readFileSync(path.join(distDir, file))).length]),
);
const sizeOf = (file) => gzipSizes.get(file) ?? fail(`the build report names ${file}, which is not in ${distDir}.`);
const sum = (files) => files.reduce((total, file) => total + sizeOf(file), 0);

const jsFiles = [...gzipSizes.keys()].filter((file) => file.endsWith(".js"));
const cssFiles = [...gzipSizes.keys()].filter((file) => file.endsWith(".css"));

const firstLoadFiles = new Set([
  ...staticClosure(chunksByFile, entries[0].file),
  ...staticClosure(chunksByFile, landing.file),
]);
/** The stylesheets that load with these chunks. */
const cssOf = (files) => [...new Set([...files].flatMap((file) => chunksByFile.get(file)?.css ?? []))];
const markdownFiles = new Set(
  chunks.filter((chunk) => chunk.name === MARKDOWN_CHUNK && chunk.facadeModule === null).map((chunk) => chunk.file),
);

const results = [];
const checkSize = (label, bytes, budget) =>
  results.push({ label, ok: bytes <= budget, detail: `${formatKb(bytes)} of ${formatKb(budget)}` });
const checkRule = (label, ok, problem) => results.push({ label, ok, detail: ok ? "yes" : problem });

checkSize("first load of / (entry + landing)", sum([...firstLoadFiles]), BUDGETS.firstLoad);

for (const file of markdownFiles) {
  checkSize(`markdown chunk ${file}`, sizeOf(file), BUDGETS.markdown);
  checkRule(
    `first load of / leaves out ${file}`,
    !firstLoadFiles.has(file),
    "the landing page downloads the markdown chunk",
  );
}
for (const page of DEFERRED_PAGES) {
  const chunk = chunkFor(page);
  checkRule(
    `first load of / leaves out ${page}`,
    chunk !== undefined && chunk.isDynamicEntry && !firstLoadFiles.has(chunk.file),
    chunk ? "the landing page downloads this page" : "the page is no longer a lazy chunk of its own",
  );
}
for (const file of jsFiles) {
  if (firstLoadFiles.has(file) || markdownFiles.has(file)) continue;
  checkSize(`chunk ${file}`, sizeOf(file), BUDGETS.chunk);
}
checkSize("all JavaScript", sum(jsFiles), BUDGETS.totalJs);
// A vendor chunk is cached across deploys only while its content stays the same, and it imports
// another chunk by its hashed name: importing an app chunk would change it with every deploy, and
// can close a cycle (react -> app -> react).
for (const chunk of chunks.filter((candidate) => candidate.vendor)) {
  const appImports = chunk.imports.filter((file) => chunksByFile.get(file)?.vendor !== true);
  checkRule(`vendor chunk ${chunk.file} imports only vendor chunks`, appImports.length === 0, `it imports ${appImports.join(", ")}`);
}
checkSize("CSS of the first load of / (entry + landing)", sum(cssOf(firstLoadFiles)), BUDGETS.css);
checkSize("all CSS together, including sheets that load after a first paint", sum(cssFiles), BUDGETS.totalCss);
const entryFiles = staticClosure(chunksByFile, entries[0].file);
// Pages are found by the modules the chunks hold, not only by facade: a page whose chunk Rollup
// left without one (the schedule page's) needs its first paint measured too.
const pageModules = new Set(
  chunks.flatMap((chunk) => [chunk.facadeModule ?? "", ...chunk.sources]).filter((module) => PAGE_MODULE.test(module)),
);
for (const module of [...pageModules].sort()) {
  const page = chunkFor(module);
  if (page === undefined || page === landing || !page.isDynamicEntry) continue;
  const pageFiles = new Set([...entryFiles, ...staticClosure(chunksByFile, page.file)]);
  checkSize(`CSS of ${module} (entry + page)`, sum(cssOf(pageFiles)), BUDGETS.css);
}

console.log(`Bundle budgets for ${distDir} (gzip)`);
for (const { label, ok, detail } of results) {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}: ${detail}`);
}
if (markdownFiles.size === 0) console.log("  note  no markdown chunk in this build yet");

const failures = results.filter((result) => !result.ok);
if (failures.length > 0) {
  console.error(`check-bundle: ${failures.length} budget${failures.length === 1 ? "" : "s"} exceeded.`);
  process.exit(1);
}
