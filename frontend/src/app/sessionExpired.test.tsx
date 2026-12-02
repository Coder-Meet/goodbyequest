import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useChatThreads } from "@/api/hooks/chat";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import { createTestQueryClient } from "@/test/queryClient";
import { demoBackend } from "@/test/server";
import { App } from "./App";
import { pageLoaders } from "./pages";
import { createAppRoutes, routerFutureFlags } from "./router";

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => null }));

/** A page that makes one authenticated request, as every real /app page does. */
function ThreadsPage() {
  useChatThreads();
  return <h1>Threads</h1>;
}

describe("an expired session, through the whole app (G-09)", () => {
  it("opens the dialog when the backend refuses even a fresh token, and signs in again to the same page", async () => {
    // Every authenticated route answers 401 "Token expired", refreshed token or not.
    demoBackend.reset("expired-session");
    const router = createMemoryRouter(createAppRoutes({ ...pageLoaders, chat: () => Promise.resolve({ Component: ThreadsPage }) }), {
      initialEntries: ["/app/chat"],
      future: routerFutureFlags,
    });
    render(<App AuthProvider={DemoAuthProvider} router={router} queryClient={createTestQueryClient()} />);

    const dialog = await screen.findByRole("alertdialog", { name: "Your session expired." });

    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Sign in again" }));

    await waitFor(() => expect(router.state.location).toMatchObject({ pathname: "/auth", search: "?redirect=%2Fapp%2Fchat" }));
    expect(router.state.historyAction).toBe("REPLACE");
  });
});
