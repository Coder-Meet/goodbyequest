import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { listFiles } from "./dist-files.mjs";

const reportedFile = { file: z.string(), sha256: z.string(), sources: z.array(z.string()) };
const reportSchema = z.object({
  version: z.literal(1),
  files: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        ...reportedFile,
        kind: z.literal("chunk"),
        name: z.string(),
        isEntry: z.boolean(),
        isDynamicEntry: z.boolean(),
        facadeModule: z.string().nullable(),
        imports: z.array(z.string()),
        css: z.array(z.string()),
        vendor: z.boolean(),
      }),
      z.object({ ...reportedFile, kind: z.literal("asset") }),
    ]),
  ),
});

/** Same place as buildReportPath() in scripts/build-report-plugin.ts, which writes the report. */
function buildReportPath(distDir) {
  const resolved = path.resolve(distDir);
  return path.join(path.dirname(resolved), ".build-report", `${path.basename(resolved)}.json`);
}

const isScript = (file) => file.endsWith(".js") || file.endsWith(".mjs");

/**
 * Reads the report the build wrote for `distDir` and makes sure the folder is still that build:
 * every reported file is there with the recorded hash, and no script is there unreported.
 * Without this, a check could pass on the strength of a report about some other build.
 *
 * Returns `{ ok: true, report }`, or `{ ok: false, problem }` with a sentence ready to print.
 */
export function readBuildReport(distDir) {
  const problem = (text) => ({ ok: false, problem: text });

  if (!existsSync(distDir)) return problem(`${distDir} not found. Run the build first.`);
  const reportPath = buildReportPath(distDir);
  if (!existsSync(reportPath)) {
    return problem(`${reportPath} not found. The build writes it, so run the build first.`);
  }

  let json;
  try {
    json = JSON.parse(readFileSync(reportPath, "utf8"));
  } catch {
    return problem(`${reportPath} is not valid JSON. Run the build again.`);
  }
  const parsed = reportSchema.safeParse(json);
  if (!parsed.success) {
    return problem(`${reportPath} is not a build report this script understands. Run the build again.`);
  }
  const report = parsed.data;

  const stale = (what) =>
    problem(`${distDir} is not the build that ${reportPath} describes: ${what}. Run the build again.`);
  const onDisk = new Set(listFiles(distDir));
  for (const { file, sha256 } of report.files) {
    if (!onDisk.has(file)) return stale(`${file} is missing`);
    const actual = createHash("sha256")
      .update(readFileSync(path.join(distDir, file)))
      .digest("hex");
    if (actual !== sha256) return stale(`${file} has changed`);
  }
  const reported = new Set(report.files.map(({ file }) => file));
  const unreported = [...onDisk].find((file) => isScript(file) && !reported.has(file));
  if (unreported !== undefined) return stale(`${unreported} is a script that is not in the report`);

  return { ok: true, report };
}
