import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * What `vite build --mode demo` reads. Test files and test helpers (src/test/, a testing/ folder,
 * a testing.tsx file) are left out: no build imports them, so changing one never makes the build
 * stale.
 */
const INPUT_DIRECTORIES = ["src", "demo-public", "public"] as const;
const INPUT_FILES = ["index.html", "vite.config.ts", "tailwind.config.ts", "postcss.config.js", "package.json", ".env", ".env.local", ".env.demo", ".env.demo.local"] as const;
const TEST_HELPERS = path.join("src", "test") + path.sep;
const TESTING_HELPER = /(^|[\\/])testing([\\/]|\.tsx?$)/;
const isTestOnly = (fromRoot: string) =>
  /\.test\.tsx?$/.test(fromRoot) || fromRoot.startsWith(TEST_HELPERS) || TESTING_HELPER.test(fromRoot);

function inputFiles(root: string): string[] {
  const nested = INPUT_DIRECTORIES.flatMap((directory) => {
    if (!existsSync(path.join(root, directory))) return [];
    return readdirSync(path.join(root, directory), { recursive: true, encoding: "utf8" })
      .map((file) => path.join(directory, file))
      .filter((fromRoot) => !isTestOnly(fromRoot))
      .map((fromRoot) => path.join(root, fromRoot));
  });
  return [...nested, ...INPUT_FILES.map((file) => path.join(root, file))].filter((file) => existsSync(file) && statSync(file).isFile());
}

/**
 * Why the demo build in `root/dist-demo` cannot be tested as it is: missing, or older than a file it
 * is built from (so the e2e run would test old code). Null when it is current.
 */
export function demoBuildProblem(root: string): string | null {
  const builtPage = path.join(root, "dist-demo", "index.html");
  if (!existsSync(builtPage)) return "No demo build found.";
  const builtAt = statSync(builtPage).mtimeMs;
  const changed = inputFiles(root).find((file) => statSync(file).mtimeMs > builtAt);
  return changed === undefined ? null : `The demo build is older than ${path.relative(root, changed)}.`;
}
