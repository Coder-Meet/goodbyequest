// Fails when a production build contains demo code, test code, the mock service worker, the
// dev-only gallery or fixture data (map 5.12 guard 4, checklist G-27).
// Usage: node scripts/check-no-demo.mjs <dist> [fixtures-dir]
// Exit code: 0 clean, 1 something demo-only was found, 2 the check could not run.
//
// Two layers. The first is exact: the build report lists every module bundled into every file, so
// a demo or test module is found whatever it looks like after minification. The second reads the
// files themselves, for anything that reached the folder without going through the bundler.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readBuildReport } from "./lib/build-report.mjs";
import { listFiles } from "./lib/dist-files.mjs";

const WORKER_FILE = "mockServiceWorker.js";
const DEFAULT_FIXTURES_DIR = "src/demo/fixtures";
const SCRIPT_EXTENSIONS = new Set([".js", ".mjs"]);
const TEXT_EXTENSIONS = new Set([...SCRIPT_EXTENSIONS, ".css", ".html", ".json", ".map", ".txt", ".webmanifest", ".svg"]);

/** Sources that must never be part of a production build, as paths relative to the project root. */
const FORBIDDEN_SOURCES = [
  { label: "demo code or fixture data", pattern: /^src\/demo\// },
  // Test helpers may import demo code, so one of them in the bundle brings demo code with it.
  // Also the helpers kept beside the code they fake (a testing/ folder, a testing.tsx file).
  { label: "test code", pattern: /^src\/test\/|^src\/.*\.test\.[cm]?[jt]sx?(\?|$)|^src\/(.+\/)?testing(\/|\.[cm]?[jt]sx?(\?|$))/ },
  { label: "the dev-only gallery", pattern: /^src\/components\/gallery\// },
  { label: "the MSW library", pattern: /(^|\/)node_modules\/(msw|@mswjs\/[^/]+)\// },
];
const SOURCES_SHOWN = 3;

/**
 * Strings that only exist in a build that contains demo code.
 *
 * MSW is matched by what the library itself always carries (its log prefix, its worker file name,
 * its docs host) and by its package specifier. A bare "msw" would also match minified identifiers.
 * The two src/ paths show up when a source map or a manifest names those modules.
 */
const MARKERS = [
  { label: "__GQ_DEMO__ (the flag set by src/demo/start.ts)", pattern: /__GQ_DEMO__/ },
  { label: "MSW runtime", pattern: /\[MSW\]|mockServiceWorker|mswjs\.io/ },
  { label: "msw package specifier", pattern: /["'`/]msw["'`/]/ },
  { label: "a src/demo/ module", pattern: /src\/demo\// },
  { label: "the dev-only gallery", pattern: /src\/components\/gallery\// },
];

/** Long enough that a match means fixture data, not a coincidence. */
const MIN_FIXTURE_STRING = 40;
const FIXTURE_STRINGS_PER_FILE = 5;
/** Printable ASCII with no character a bundler might escape or re-quote. */
const STABLE_TEXT = /^[\x20-\x7E]+$/;
const ESCAPED_CHARACTERS = /["'`\\$]/;

function fail(message) {
  console.error(`check-no-demo: ${message}`);
  process.exit(2);
}

function collectStrings(value, into) {
  if (typeof value === "string") {
    if (value.length >= MIN_FIXTURE_STRING && STABLE_TEXT.test(value) && !ESCAPED_CHARACTERS.test(value)) {
      into.add(value);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, into);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, into);
  }
}

const sha256 = (content) => createHash("sha256").update(content).digest("hex");

/**
 * What the second layer recognises fixture data by: the hash of every fixture file, which finds a
 * file copied as it is, and a few of the longest strings from each, which find its text inside
 * another file. Fixtures with only short values (seat counts, term lists) have no such strings,
 * which is why reading files is the second layer and not the first.
 */
function loadFixtures(fixturesDir) {
  const files = listFiles(fixturesDir).filter((name) => name.endsWith(".json"));
  const hashes = new Map();
  const strings = [];
  for (const file of files) {
    const content = readFileSync(path.join(fixturesDir, file));
    hashes.set(sha256(content), file);

    const found = new Set();
    collectStrings(JSON.parse(content.toString("utf8")), found);
    const longest = [...found].sort((a, b) => b.length - a.length).slice(0, FIXTURE_STRINGS_PER_FILE);
    for (const text of longest) strings.push({ file, text });
  }
  return { count: files.length, hashes, strings };
}

/** "a, b, c and 4 more" */
function summarise(sources) {
  const shown = sources.slice(0, SOURCES_SHOWN).join(", ");
  return sources.length > SOURCES_SHOWN ? `${shown} and ${sources.length - SOURCES_SHOWN} more` : shown;
}

const [distDir, fixturesDir = DEFAULT_FIXTURES_DIR] = process.argv.slice(2);
if (!distDir) fail("usage: node scripts/check-no-demo.mjs <dist> [fixtures-dir]");
if (!existsSync(fixturesDir)) fail(`${fixturesDir} not found, so fixture data cannot be recognised.`);

const build = readBuildReport(distDir);
if (!build.ok) fail(build.problem);
const { report } = build;
// The patterns above only work on paths relative to the project root. Every build of this app
// bundles src/main.tsx, so a report with nothing under src/ has paths this check cannot read.
if (!report.files.some(({ sources }) => sources.some((source) => source.startsWith("src/")))) {
  fail("the build report names no module under src/, so bundled modules cannot be recognised.");
}

const fixtures = loadFixtures(fixturesDir);
if (fixtures.strings.length === 0) fail(`${fixturesDir} has no usable fixture strings.`);

const findings = [];

// Layer 1: what each file was built from.
for (const { kind, file, sources } of report.files) {
  for (const { label, pattern } of FORBIDDEN_SOURCES) {
    const matches = sources.filter((source) => pattern.test(source));
    if (matches.length > 0) findings.push(`${file}: built from ${label}: ${summarise(matches)}`);
  }
  // Vite bundles a web worker on its own, and a plugin can emit a finished script. Either way the
  // report has no module list for the file, so nothing here can vouch for what is in it.
  if (kind === "asset" && SCRIPT_EXTENSIONS.has(path.extname(file))) {
    findings.push(`${file}: a script with no module list (a web worker, or a file a plugin emitted), so it cannot be checked`);
  }
}

// Layer 2: what each file contains.
for (const file of listFiles(distDir)) {
  if (path.basename(file) === WORKER_FILE) {
    findings.push(`${file}: the mock service worker file`);
  }
  const content = readFileSync(path.join(distDir, file));
  const copyOf = fixtures.hashes.get(sha256(content));
  if (copyOf !== undefined) findings.push(`${file}: a copy of the fixture file ${copyOf}`);
  if (!TEXT_EXTENSIONS.has(path.extname(file))) continue;

  const text = content.toString("utf8");
  for (const { label, pattern } of MARKERS) {
    if (pattern.test(text)) findings.push(`${file}: ${label}`);
  }
  const fixture = fixtures.strings.find((sample) => text.includes(sample.text));
  if (fixture) {
    findings.push(`${file}: fixture data from ${fixture.file} ("${fixture.text.slice(0, 60)}")`);
  }
}

if (findings.length > 0) {
  console.error(`check-no-demo: ${distDir} contains demo-only content:`);
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
const moduleCount = report.files.reduce((total, { sources }) => total + sources.length, 0);
console.log(
  `check-no-demo: ${distDir} is clean (checked ${moduleCount} bundled modules against ${fixtures.count} fixture files).`,
);
