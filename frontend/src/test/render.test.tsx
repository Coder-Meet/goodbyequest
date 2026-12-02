import { screen, waitFor } from "@testing-library/react";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import { callApi } from "./api";
import { errorResponses } from "./factories";
import { renderWithProviders } from "./render";
import { demoBackend, server } from "./server";

describe("renderWithProviders", () => {
  it("mounts the real router on the given route, signed in by default", async () => {
    const { router } = renderWithProviders({ route: "/app/watchlist" });
    expect(await screen.findByRole("heading", { level: 1, name: "Watchlist" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/app/watchlist");
  });

  it("holds the session in loading when asked, showing the full-page loader instead of the page", async () => {
    const { router } = renderWithProviders({ route: "/app/chat", auth: "loading" });
    // Once the route's code has loaded, the loader is the session guard's, not the router's own.
    await waitFor(() => expect(router.state.initialized).toBe(true));
    // The guard's loader is drawn in the shell's frame, committed in a transition after
    // `initialized`, so wait for it rather than read it synchronously.
    expect(await screen.findByText("Checking your sign-in…")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "AI Chat" })).not.toBeInTheDocument();
  });

  it("seeds the demo backend in the chosen scenario, with fresh data each time", async () => {
    const { backend } = renderWithProviders({ scenario: "empty" });
    expect(backend.scenario()).toBe("empty");
    expect((await callApi("/api/schedules")).body).toEqual([]);

    await callApi("/api/schedules", { method: "POST", body: { name: "Leftover" } });
    renderWithProviders({ scenario: "empty" });
    expect((await callApi("/api/schedules")).body).toEqual([]);
  });

  it("gives every render its own query client with retries off", () => {
    const first = renderWithProviders();
    const second = renderWithProviders();
    expect(first.queryClient).not.toBe(second.queryClient);
    expect(first.queryClient.getDefaultOptions().queries?.retry).toBe(false);
  });
});

describe("the test server", () => {
  it("lets a test override one response, and setup removes the override afterwards", async () => {
    server.use(http.get("*/api/watchlist", () => errorResponses.internal()));
    expect((await callApi("/api/watchlist")).status).toBe(500);
  });

  it("is back to the demo handlers in the next test", async () => {
    expect((await callApi("/api/watchlist")).status).toBe(200);
    expect(demoBackend.scenario()).toBe("default");
  });
});
