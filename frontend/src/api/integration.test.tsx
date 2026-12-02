import { screen } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import publicTerms from "@/demo/fixtures/public/terms.json";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";
import { createApiClient } from "./client";

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => null }));

/** The client on the real fetch, as the app runs it, with MSW answering. */
function realClient() {
  return createApiClient({
    baseUrl: window.location.origin,
    getToken: () => Promise.resolve("token-a"),
    onUnauthorized: () => undefined,
  });
}

describe("the client on the real fetch (MSW)", () => {
  it("sends the token and parses the answer", async () => {
    let authorization: string | null = null;
    server.use(
      http.get("/api/ping", ({ request }) => {
        authorization = request.headers.get("Authorization");
        return HttpResponse.json({ pong: true, extra: 1 });
      }),
    );
    await expect(realClient().request({ path: "/api/ping", schema: z.object({ pong: z.boolean() }) })).resolves.toEqual({
      pong: true,
    });
    expect(authorization).toBe("Bearer token-a");
  });

  it("reports a request the caller cancelled while it was on the network as aborted, not as a timeout", async () => {
    let reachServer: () => void = () => undefined;
    const reachedServer = new Promise<void>((resolve) => {
      reachServer = resolve;
    });
    server.use(
      http.get("/api/ping", async () => {
        reachServer();
        await delay("infinite");
        return HttpResponse.json({ pong: true });
      }),
    );
    const controller = new AbortController();
    const pending = realClient().request({ path: "/api/ping", schema: z.unknown(), signal: controller.signal });
    await reachedServer;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: "aborted" });
  });

  it("reads a plain-text 500 without throwing from the parser", async () => {
    server.use(http.get("/api/ping", () => new HttpResponse("Internal Server Error", { status: 500 })));
    await expect(realClient().request({ path: "/api/ping", schema: z.unknown() })).rejects.toMatchObject({
      kind: "server",
      status: 500,
      serverMessage: undefined,
    });
  });
});

describe("the app on the real data layer", () => {
  it("loads the terms from GET /api/terms, with the session’s token, before showing a page (G-12, G-13)", async () => {
    let authorization: string | null = null;
    server.use(
      http.get("/api/terms", ({ request }) => {
        authorization = request.headers.get("Authorization");
        return HttpResponse.json(publicTerms);
      }),
    );
    renderWithProviders({ route: "/app/courses" });
    expect(await screen.findByRole("heading", { level: 1, name: "Courses" })).toBeVisible();
    expect(authorization).toBe("Bearer demo-token");
  });

  it("shows the term gate’s error, with Retry, when the terms cannot be loaded", async () => {
    server.use(http.get("/api/terms", () => new HttpResponse("<html>Bad gateway</html>", { status: 502 })));
    renderWithProviders({ route: "/app/courses" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});
