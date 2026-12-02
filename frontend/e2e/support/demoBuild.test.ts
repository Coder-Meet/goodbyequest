import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { demoBuildProblem } from "./demoBuild";

const workspace = mkdtempSync(path.join(tmpdir(), "gq-demo-build-"));
afterAll(() => rmSync(workspace, { recursive: true, force: true }));

const BUILT_AT = new Date("2026-11-20T12:00:00Z");
const BEFORE = new Date("2026-11-20T11:00:00Z");
const AFTER = new Date("2026-11-20T13:00:00Z");

let trees = 0;
/** A project whose sources all predate a demo build made at BUILT_AT. */
function project(): string {
  trees += 1;
  const root = path.join(workspace, `tree-${trees}`);
  for (const [file, time] of [
    ["index.html", BEFORE],
    ["src/main.tsx", BEFORE],
    ["dist-demo/index.html", BUILT_AT],
  ] as const) {
    write(root, file, time);
  }
  return root;
}

function write(root: string, file: string, time: Date): void {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, "");
  utimesSync(target, time, time);
}

describe("demoBuildProblem", () => {
  it("reports a missing demo build", () => {
    const root = project();
    rmSync(path.join(root, "dist-demo"), { recursive: true });
    expect(demoBuildProblem(root)).toBe("No demo build found.");
  });

  it("accepts a build newer than everything it is made from", () => {
    expect(demoBuildProblem(project())).toBeNull();
  });

  it.each(["src/features/chat/ChatPage.tsx", "demo-public/mockServiceWorker.js", "public/favicon.svg", "vite.config.ts", ".env.local"])(
    "reports a build older than %s",
    (file) => {
      const root = project();
      write(root, file, AFTER);
      expect(demoBuildProblem(root)).toBe(`The demo build is older than ${file}.`);
    },
  );

  it.each(["src/features/chat/ChatPage.test.tsx", "src/test/render.tsx", "src/auth/testing/fakeAuth.tsx", "src/api/testing.tsx"])(
    "ignores %s, which no build reads",
    (file) => {
      const root = project();
      write(root, file, AFTER);
      expect(demoBuildProblem(root)).toBeNull();
    },
  );
});
