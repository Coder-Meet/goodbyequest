import { describe, expect, it } from "vitest";
import { termsResponseSchema } from "../../src/api/schemas/terms";

/** Read-only checks against a deployed site (FRONTEND-MAP 5.11). GET requests only. */
const BASE_URL = (process.env.SMOKE_BASE_URL ?? "https://www.goodbyequest.com").replace(/\/+$/, "");

const get = (path: string) => fetch(`${BASE_URL}${path}`, { headers: { "User-Agent": "goodbyequest-smoke-test" } });

describe(`smoke test of ${BASE_URL}`, () => {
  it("serves the app shell at /", async () => {
    const response = await get("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain('<div id="root">');
  });

  it("answers GET /api/ping", async () => {
    const response = await get("/api/ping");
    expect(response.status).toBe(200);
  });

  it("returns terms that match the schema the app parses, with at least one active term", async () => {
    const response = await get("/api/terms");
    expect(response.status).toBe(200);
    const terms = termsResponseSchema.parse(await response.json());
    expect(terms.terms.filter((term) => term.is_active).length).toBeGreaterThan(0);
  });
});
