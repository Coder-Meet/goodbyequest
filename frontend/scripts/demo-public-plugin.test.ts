import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createLogger, createServer, type Logger, preview } from "vite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { demoPublicPlugin, holdBackendRequests, listDemoPublicFiles, resolveDemoPublicFile } from "./demo-public-plugin";

// The real path: Vite cannot serve a root that is a symlink, and macOS's temp folder is one.
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gq-demo-public-")));
const dir = path.join(root, "demo-public");
mkdirSync(path.join(dir, "nested"), { recursive: true });
writeFileSync(path.join(dir, "mockServiceWorker.js"), "// worker");
writeFileSync(path.join(dir, "nested", "inner.js"), "// inner");
writeFileSync(path.join(root, "secret.txt"), "outside the folder");

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("listDemoPublicFiles", () => {
  it("lists the files directly inside the folder", () => {
    expect(listDemoPublicFiles(dir)).toEqual(["mockServiceWorker.js"]);
  });

  it("is empty for a folder that does not exist", () => {
    expect(listDemoPublicFiles(path.join(root, "missing"))).toEqual([]);
  });
});

describe("resolveDemoPublicFile", () => {
  it("maps a URL to a file in the folder, ignoring the query string", () => {
    expect(resolveDemoPublicFile(dir, "/mockServiceWorker.js?v=2")).toBe(path.join(dir, "mockServiceWorker.js"));
  });

  it.each([
    ["the site root", "/"],
    ["a file that is not there", "/other.js"],
    ["a nested file", "/nested/inner.js"],
    ["a folder", "/nested"],
    ["a path that climbs out", "/../secret.txt"],
    ["an encoded path that climbs out", "/..%2Fsecret.txt"],
    ["a backslash path", "/..%5Csecret.txt"],
    ["a dotfile", "/.env"],
    ["a malformed escape", "/%E0%A4%A"],
  ])("serves nothing for %s", (_name, url) => {
    expect(resolveDemoPublicFile(dir, url)).toBeNull();
  });
});

describe("holdBackendRequests", () => {
  it.each(["/api/courses/search?sort_by=alpha&term=1271&limit=1&offset=0", "/api/schedules", "/health", "/health?probe=1"])(
    "neither answers nor passes on %s, and says so",
    (url) => {
      const warn = vi.fn();
      const next = vi.fn();
      holdBackendRequests({ warn })({ method: "GET", url }, undefined, next);
      expect(next).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`left GET ${url} unanswered`));
    },
  );

  it("names the page that sent a held request, so a stray one can be traced", () => {
    const warn = vi.fn();
    holdBackendRequests({ warn })({ method: "GET", url: "/api/watchlist?term=1271", headers: { referer: "http://localhost:4173/app/settings" } }, undefined, vi.fn());
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("left GET /api/watchlist?term=1271 from http://localhost:4173/app/settings unanswered"));
  });

  it.each(["/", "/app/courses", "/src/api/client.ts", "/apis", "/healthz", "/api", "/mockServiceWorker.js", "/assets/api-1a2b.js"])(
    "passes %s on to the rest of the server",
    (url) => {
      const warn = vi.fn();
      const next = vi.fn();
      holdBackendRequests({ warn })({ method: "GET", url }, undefined, next);
      expect(next).toHaveBeenCalledOnce();
      expect(warn).not.toHaveBeenCalled();
    },
  );
});

/** A real server of each kind the demo runs on, with the plugin as vite.config.ts adds it. */
async function startServer(kind: "dev" | "preview", warn: Logger["warn"]): Promise<{ base: string; close: () => Promise<void> }> {
  const outDir = path.join(root, "dist-demo");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>demo</title>");
  writeFileSync(path.join(outDir, "index.html"), "<!doctype html><title>demo</title>");
  const config = {
    configFile: false as const,
    root,
    plugins: [demoPublicPlugin(dir)],
    build: { outDir },
    customLogger: { ...createLogger("silent"), warn },
  };
  const server =
    kind === "dev"
      ? await (await createServer({ ...config, server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { noDiscovery: true } })).listen()
      : await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
  const address = server.httpServer?.address() ?? null;
  if (address === null || typeof address === "string") throw new Error(`The ${kind} server has no port.`);
  return { base: `http://127.0.0.1:${address.port}`, close: () => server.close() };
}

describe("demoPublicPlugin on the demo's servers", () => {
  it.each(["dev", "preview"] as const)("%s: holds a backend request the worker let through, and still serves the app", async (kind) => {
    const warn = vi.fn();
    const { base, close } = await startServer(kind, warn);
    try {
      const page = await fetch(`${base}/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("<title>demo</title>");

      const held = new AbortController();
      let settled = false;
      const answer = fetch(`${base}/api/schedules?term=1271`, { signal: held.signal }).then(
        (response) => `answered ${response.status}`,
        (error: unknown) => (error instanceof Error ? error.name : "failed"),
      );
      void answer.finally(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("left GET /api/schedules?term=1271 unanswered")));
      // A server that answered would have done so by now; this one leaves it to the page.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(settled).toBe(false);
      held.abort();
      expect(await answer).toBe("AbortError");
    } finally {
      await close();
    }
  });

  it("dev: serves the mock service worker from its own folder", async () => {
    const { base, close } = await startServer("dev", vi.fn());
    try {
      const worker = await fetch(`${base}/mockServiceWorker.js`);
      expect(worker.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
      expect(await worker.text()).toBe("// worker");
    } finally {
      await close();
    }
  });
});
