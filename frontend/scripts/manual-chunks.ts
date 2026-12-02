import type { Rollup } from "vite";

export interface ChunkGroup {
  /** Output chunk name. */
  name: string;
  /** Packages whose modules always belong to this chunk. */
  packages: readonly (string | RegExp)[];
}

/** The slice of Rollup's module info this file reads; small enough to fake in tests. */
export type ModuleGraph = (id: string) => Pick<Rollup.ModuleInfo, "importedIds" | "importers"> | null;

const NODE_MODULES = "/node_modules/";

/**
 * Rollup's interop helper for CommonJS packages. React, React DOM and several markdown packages are
 * CommonJS, and so is a little app-side code, so the helper is shared by vendor and app chunks alike.
 * Left to Rollup it lands in whichever chunk loads first, which can be an app chunk: every vendor
 * chunk then imports that app chunk (a react -> app -> react cycle), and the vendor files change with
 * every app deploy, which defeats caching them.
 */
export const COMMONJS_HELPERS = "\0commonjsHelpers.js";

/** `/x/node_modules/@scope/pkg/file.js` gives `@scope/pkg`; a path outside node_modules gives null. */
export function packageNameOf(id: string): string | null {
  const index = id.lastIndexOf(NODE_MODULES);
  if (index === -1) return null;
  const [first, second] = id.slice(index + NODE_MODULES.length).split("/");
  if (first === undefined || first === "") return null;
  if (!first.startsWith("@")) return first;
  return second === undefined ? null : `${first}/${second}`;
}

function isRoot(id: string, group: ChunkGroup): boolean {
  const name = packageNameOf(id);
  if (name === null) return false;
  return group.packages.some((pattern) => (typeof pattern === "string" ? pattern === name : pattern.test(name)));
}

function reachableFrom(roots: ReadonlySet<string>, graph: ModuleGraph): Set<string> {
  const seen = new Set(roots);
  const queue = [...roots];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const imported of graph(id)?.importedIds ?? []) {
      if (!seen.has(imported)) {
        seen.add(imported);
        queue.push(imported);
      }
    }
  }
  return seen;
}

/**
 * Assigns each module to at most one group: the group's own packages, plus every dependency that
 * nothing outside the group imports.
 *
 * Used with `output.onlyExplicitManualChunks`, so Rollup places only the modules named here.
 * Naming just the root packages is then not enough: their private dependencies (micromark for
 * react-markdown, for example) would land in whichever page chunk loads them first, and the
 * per-chunk budgets in scripts/check-bundle.mjs would measure the wrong thing. Pulling in every
 * dependency is wrong the other way: a helper shared with the landing page would drag the whole
 * group into the first load.
 */
export function assignChunkGroups(
  groups: readonly ChunkGroup[],
  moduleIds: Iterable<string>,
  graph: ModuleGraph,
): Map<string, string> {
  const ids = [...moduleIds];
  const assignment = new Map<string, string>();

  for (const group of groups) {
    const roots = new Set(ids.filter((id) => isRoot(id, group)));
    const members = reachableFrom(roots, graph);

    // Dropping one module can expose another, so repeat until nothing changes.
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of members) {
        if (roots.has(id)) continue;
        const importers = graph(id)?.importers ?? [];
        if (importers.some((importer) => !members.has(importer))) {
          members.delete(id);
          changed = true;
        }
      }
    }

    for (const id of members) {
      if (!assignment.has(id)) assignment.set(id, group.name);
    }
  }

  // The CommonJS helper goes to the first group whose modules use it (react, which loads first).
  const helperImporters = graph(COMMONJS_HELPERS)?.importers ?? [];
  const helperOwner = groups.find((group) => helperImporters.some((importer) => assignment.get(importer) === group.name));
  if (helperOwner !== undefined) assignment.set(COMMONJS_HELPERS, helperOwner.name);
  return assignment;
}

/** Rollup `output.manualChunks` built from `assignChunkGroups`. */
export function createManualChunks(groups: readonly ChunkGroup[]): Rollup.GetManualChunk {
  // Rollup asks once per module. Each build has its own module graph, and so its own
  // getModuleInfo, which makes that function a safe cache key in watch mode too.
  const assignments = new WeakMap<Rollup.GetModuleInfo, Map<string, string>>();
  return (id, { getModuleIds, getModuleInfo }) => {
    let assignment = assignments.get(getModuleInfo);
    if (assignment === undefined) {
      assignment = assignChunkGroups(groups, getModuleIds(), getModuleInfo);
      assignments.set(getModuleInfo, assignment);
    }
    return assignment.get(id);
  };
}

/**
 * Rollup `output.chunkFileNames`. Rollup names a chunk after its entry module's file, so a package
 * loaded lazily through a subpath (`@vercel/analytics/react`, whose file is `react/index.mjs`) would
 * be called `react-<hash>.js`, beside the real react chunk. A chunk whose entry is in a package is
 * named after the package instead; every other chunk keeps Vite's default name.
 */
export function chunkFileName(chunk: Pick<Rollup.PreRenderedChunk, "facadeModuleId">): string {
  const name = chunk.facadeModuleId === null ? null : packageNameOf(chunk.facadeModuleId);
  if (name === null) return "assets/[name]-[hash].js";
  return `assets/${name.replace(/^@/, "").replace("/", "-")}-[hash].js`;
}
