import { describe, expect, it } from "vitest";
import { assignChunkGroups, type ChunkGroup, chunkFileName, COMMONJS_HELPERS, type ModuleGraph, packageNameOf } from "./manual-chunks";

const nm = (path: string) => `/repo/node_modules/${path}`;

/** Builds a module graph from "importer -> imported" edges. */
function graphOf(edges: readonly (readonly [string, string])[]): { ids: string[]; graph: ModuleGraph } {
  const ids = [...new Set(edges.flat())];
  const graph: ModuleGraph = (id) => ({
    importedIds: edges.filter(([from]) => from === id).map(([, to]) => to),
    importers: edges.filter(([, to]) => to === id).map(([from]) => from),
  });
  return { ids, graph };
}

const GROUPS: readonly ChunkGroup[] = [
  { name: "react", packages: ["react", "react-dom"] },
  { name: "auth", packages: [/^@clerk\//] },
  { name: "markdown", packages: ["react-markdown"] },
];

describe("packageNameOf", () => {
  it.each([
    [nm("react/index.js"), "react"],
    [nm("@clerk/react/dist/index.mjs"), "@clerk/react"],
    [nm("a/node_modules/b/index.js"), "b"],
    ["/repo/src/main.tsx", null],
    [nm("@clerk"), null],
  ])("reads %s as %j", (id, expected) => {
    expect(packageNameOf(id)).toBe(expected);
  });
});

describe("chunkFileName", () => {
  it.each([
    [nm("@vercel/analytics/dist/react/index.mjs"), "assets/vercel-analytics-[hash].js"],
    [nm("@vercel/speed-insights/dist/react/index.mjs"), "assets/vercel-speed-insights-[hash].js"],
    [nm("msw/lib/browser/index.mjs"), "assets/msw-[hash].js"],
    ["/repo/src/features/chat/ChatPage.tsx", "assets/[name]-[hash].js"],
    [null, "assets/[name]-[hash].js"],
  ])("names the chunk whose entry is %s %s", (facadeModuleId, expected) => {
    expect(chunkFileName({ facadeModuleId })).toBe(expected);
  });
});

describe("assignChunkGroups", () => {
  it("keeps Rollup's CommonJS helper in the first group that uses it, so no vendor chunk imports an app chunk for it", () => {
    const { ids, graph } = graphOf([
      ["/repo/src/main.tsx", nm("react/index.js")],
      ["/repo/src/lib/legacy.cjs", COMMONJS_HELPERS],
      [nm("react-markdown/index.js"), nm("extend/index.js")],
      ["/repo/src/chat.tsx", nm("react-markdown/index.js")],
      [nm("extend/index.js"), COMMONJS_HELPERS],
      [nm("react/index.js"), COMMONJS_HELPERS],
    ]);
    expect(assignChunkGroups(GROUPS, ids, graph).get(COMMONJS_HELPERS)).toBe("react");
  });

  it("leaves the CommonJS helper to Rollup when only app code uses it", () => {
    const { ids, graph } = graphOf([
      ["/repo/src/main.tsx", nm("react/index.js")],
      ["/repo/src/lib/legacy.cjs", COMMONJS_HELPERS],
    ]);
    expect(assignChunkGroups(GROUPS, ids, graph).has(COMMONJS_HELPERS)).toBe(false);
  });

  it("puts a group's packages and their private dependencies in the group's chunk", () => {
    const { ids, graph } = graphOf([
      ["/repo/src/chat.tsx", nm("react-markdown/index.js")],
      [nm("react-markdown/index.js"), nm("micromark/index.js")],
      [nm("micromark/index.js"), nm("micromark-util/index.js")],
    ]);
    const assignment = assignChunkGroups(GROUPS, ids, graph);
    expect(assignment.get(nm("react-markdown/index.js"))).toBe("markdown");
    expect(assignment.get(nm("micromark/index.js"))).toBe("markdown");
    expect(assignment.get(nm("micromark-util/index.js"))).toBe("markdown");
    expect(assignment.has("/repo/src/chat.tsx")).toBe(false);
  });

  it("leaves out a dependency that code outside the group also imports, and whatever hangs off it", () => {
    const { ids, graph } = graphOf([
      [nm("react-markdown/index.js"), nm("shared-util/index.js")],
      [nm("shared-util/index.js"), nm("shared-util-dep/index.js")],
      ["/repo/src/landing.tsx", nm("shared-util/index.js")],
    ]);
    const assignment = assignChunkGroups(GROUPS, ids, graph);
    expect(assignment.get(nm("react-markdown/index.js"))).toBe("markdown");
    expect(assignment.has(nm("shared-util/index.js"))).toBe(false);
    expect(assignment.has(nm("shared-util-dep/index.js"))).toBe(false);
  });

  it("matches scoped packages by pattern", () => {
    const { ids, graph } = graphOf([
      ["/repo/src/auth.tsx", nm("@clerk/react/index.mjs")],
      [nm("@clerk/react/index.mjs"), nm("@clerk/shared/index.mjs")],
    ]);
    const assignment = assignChunkGroups(GROUPS, ids, graph);
    expect(assignment.get(nm("@clerk/react/index.mjs"))).toBe("auth");
    expect(assignment.get(nm("@clerk/shared/index.mjs"))).toBe("auth");
  });

  it("gives a module two groups could claim to the group listed first", () => {
    const { ids, graph } = graphOf([
      [nm("react-dom/index.js"), nm("scheduler/index.js")],
      [nm("react-markdown/index.js"), nm("react/index.js")],
    ]);
    const assignment = assignChunkGroups(GROUPS, ids, graph);
    expect(assignment.get(nm("react/index.js"))).toBe("react");
    expect(assignment.get(nm("scheduler/index.js"))).toBe("react");
  });

  it("assigns nothing when no module belongs to a group", () => {
    const { ids, graph } = graphOf([["/repo/src/main.tsx", "/repo/src/app.tsx"]]);
    expect(assignChunkGroups(GROUPS, ids, graph).size).toBe(0);
  });
});
