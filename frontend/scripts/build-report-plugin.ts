import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normalizePath, type Plugin, type Rollup } from "vite";

interface ReportedFile {
  /** Path inside the output folder, with forward slashes. */
  file: string;
  /** Of the file as written, so a check can tell that the folder is still the build described here. */
  sha256: string;
  /** Where the content came from: the modules bundled into a chunk, or the file an asset was read from. */
  sources: string[];
}

export interface ReportedChunk extends ReportedFile {
  kind: "chunk";
  name: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  /** The module this chunk stands for (a page, or index.html for the entry); null for a shared chunk. */
  facadeModule: string | null;
  /** Files of the chunks this one imports statically, and so always downloads with it. */
  imports: string[];
  /** The stylesheets Vite loads with this chunk: the CSS its own modules import. */
  css: string[];
  /** One of the named vendor chunks (react, auth, markdown, zod), cached across deploys. */
  vendor: boolean;
}

export interface ReportedAsset extends ReportedFile {
  kind: "asset";
}

export interface BuildReport {
  version: 1;
  files: (ReportedChunk | ReportedAsset)[];
}

/**
 * Where the report for a build into `outDir` goes: beside the output folder, never inside it,
 * because it lists source paths and the output folder is published as it is.
 * scripts/lib/build-report.mjs reads it from the same place.
 */
export function buildReportPath(outDir: string): string {
  return path.join(path.dirname(outDir), ".build-report", `${path.basename(outDir)}.json`);
}

/**
 * A module id as a path relative to the project root: "src/demo/start.ts",
 * "node_modules/msw/lib/index.mjs", or "../shared/x.ts" for a file outside it.
 *
 * Plugins mark virtual modules with a leading NUL, which is dropped so that a wrapped file
 * ("\0/repo/node_modules/x/index.js?commonjs-module") still reads as the file it wraps. Ids that
 * are not file paths ("vite/preload-helper.js") are returned as they are.
 */
export function toSourcePath(root: string, id: string): string {
  const file = normalizePath(id.replace(/^\0+/, ""));
  return path.isAbsolute(file) ? normalizePath(path.relative(root, file)) : file;
}

function describeOutput(
  output: Rollup.OutputChunk | Rollup.OutputAsset,
  root: string,
  sha256: string,
  vendorChunks: ReadonlySet<string>,
): ReportedChunk | ReportedAsset {
  if (output.type === "asset") {
    const sources = output.originalFileNames.map((name) => toSourcePath(root, name)).sort();
    return { kind: "asset", file: output.fileName, sha256, sources };
  }
  return {
    kind: "chunk",
    file: output.fileName,
    sha256,
    name: output.name,
    isEntry: output.isEntry,
    isDynamicEntry: output.isDynamicEntry,
    facadeModule: output.facadeModuleId === null ? null : toSourcePath(root, output.facadeModuleId),
    imports: [...output.imports].sort(),
    css: [...(output.viteMetadata?.importedCss ?? [])].sort(),
    // A manual chunk has no facade and the group's name; a lazily loaded package can share the name
    // ("react", for @vercel/analytics/react) but stands for its entry module.
    vendor: output.facadeModuleId === null && !output.isEntry && vendorChunks.has(output.name),
    // Rollup lists only the modules it placed in the chunk. A module that tree-shaking removed
    // (the demo entry behind `if (IS_DEMO)` in a production build) is in the module graph but not here.
    sources: Object.keys(output.modules)
      .map((id) => toSourcePath(root, id))
      .sort(),
  };
}

/**
 * Records what each output file was built from, in a JSON report beside the output folder.
 *
 * scripts/check-no-demo.mjs uses it to refuse a production build that bundled demo or test code,
 * whatever that code looks like after minification; scripts/check-bundle.mjs uses it to work out
 * what the first load of "/" downloads, and that no vendor chunk imports app code.
 *
 * `vendorChunks` names the manual vendor chunks (vite.config.ts's chunk groups).
 */
export function buildReportPlugin({ vendorChunks = [] }: { vendorChunks?: readonly string[] } = {}): Plugin {
  const vendorNames = new Set(vendorChunks);
  let root = "";
  let outDir = "";

  return {
    name: "gq:build-report",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      root = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    buildStart() {
      // A build that fails must not leave the previous build's report behind.
      rmSync(buildReportPath(outDir), { force: true });
    },
    writeBundle(_options, bundle) {
      const sha256Of = (file: string) =>
        createHash("sha256")
          .update(readFileSync(path.join(outDir, file)))
          .digest("hex");
      const report: BuildReport = {
        version: 1,
        files: Object.values(bundle)
          .map((output) => describeOutput(output, root, sha256Of(output.fileName), vendorNames))
          .sort((a, b) => a.file.localeCompare(b.file)),
      };

      const reportPath = buildReportPath(outDir);
      mkdirSync(path.dirname(reportPath), { recursive: true });
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    },
  };
}
