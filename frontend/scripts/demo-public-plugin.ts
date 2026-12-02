import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Logger, Plugin } from "vite";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

/** Names of the files directly inside `dir`. A missing directory has none. */
export function listDemoPublicFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

/**
 * Maps a request URL to a file directly inside `dir`, or null.
 * Only top-level names match, so no request can reach outside the folder.
 */
export function resolveDemoPublicFile(dir: string, url: string): string | null {
  let name: string;
  try {
    name = decodeURIComponent(new URL(url, "http://localhost").pathname).slice(1);
  } catch {
    // A malformed escape sequence is not one of our files.
    return null;
  }
  if (name === "" || name.startsWith(".") || name.includes("/") || name.includes("\\")) return null;
  const file = path.join(dir, name);
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

/** The backend's paths, as the demo's worker matches them (`isBackendPath` in src/demo/start.ts). */
function isBackendRequest(url: string): boolean {
  const { pathname } = new URL(url, "http://localhost");
  return pathname === "/health" || pathname.startsWith("/api/");
}

/**
 * Leaves a backend request that reached the server unanswered. In a demo run the mock service worker
 * answers every backend path, so one only gets here past it: MSW stops answering a page as soon as
 * the page starts to unload (its client posts CLIENT_CLOSED on `beforeunload`), and a request the
 * leaving page still sends, such as a rail count whose code loaded late, goes to the network. Nothing
 * here can answer it truthfully, and the 404 the server would give puts an error in the console just
 * as the next page loads (the flaky e2e/errors.spec.ts "Settings and a professor page" test). Held,
 * the request is dropped by the browser with its page. A page that is staying never sends one; if a
 * fault ever made it, its request would hang where the test can see it, with this line beside it.
 */
export function holdBackendRequests(logger: Pick<Logger, "warn">) {
  return (request: { method?: string; url?: string; headers?: { referer?: string } }, _response: unknown, next: () => void): void => {
    if (request.url === undefined || !isBackendRequest(request.url)) {
      next();
      return;
    }
    // The page that sent it, so a stray request names its sender: a page that was leaving is expected.
    const sender = request.headers?.referer === undefined ? "" : ` from ${request.headers.referer}`;
    logger.warn(
      `demo: left ${request.method ?? "GET"} ${request.url}${sender} unanswered: it got past the mock service worker, which stops answering a page that is unloading.`,
    );
  };
}

/**
 * Serves and copies `dir` (the mock service worker) for demo runs only, and keeps every backend path
 * on the demo's servers away from the network (`holdBackendRequests`).
 *
 * The worker script deliberately lives outside public/, so a production build has no script that
 * a browser could register. vite.config.ts adds this plugin only when the mode is "demo".
 */
export function demoPublicPlugin(dir: string): Plugin {
  return {
    name: "gq:demo-public",
    configureServer(server) {
      server.middlewares.use(holdBackendRequests(server.config.logger));
      server.middlewares.use((request, response, next) => {
        const file = request.url === undefined ? null : resolveDemoPublicFile(dir, request.url);
        if (file === null) {
          next();
          return;
        }
        response.setHeader("Content-Type", CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream");
        createReadStream(file).pipe(response);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(holdBackendRequests(server.config.logger));
    },
    generateBundle() {
      for (const name of listDemoPublicFiles(dir)) {
        this.emitFile({ type: "asset", fileName: name, source: readFileSync(path.join(dir, name)) });
      }
    },
  };
}
