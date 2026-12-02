import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, Navigate, NavigationType, RouterProvider, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { RootLayout } from "@/app/RootLayout";
import { routerFutureFlags } from "@/app/router";
import { createInAppHistory } from "./inAppHistory";
import { useBackTo } from "./useBackTo";

describe("createInAppHistory", () => {
  it("knows of no app page before the entry the app opened on", () => {
    const history = createInAppHistory();
    history.record(NavigationType.Pop, "default");
    expect(history.hasInAppEntryBefore("default")).toBe(false);
  });

  it("knows a pushed entry has the app page it was pushed from before it", () => {
    const history = createInAppHistory();
    history.record(NavigationType.Pop, "default");
    history.record(NavigationType.Push, "a");
    expect(history.hasInAppEntryBefore("a")).toBe(true);
  });

  it("passes what was before an entry on to the entry that replaces it", () => {
    const history = createInAppHistory();
    history.record(NavigationType.Pop, "default");
    history.record(NavigationType.Replace, "redirected");
    history.record(NavigationType.Push, "a");
    history.record(NavigationType.Replace, "a-with-query");
    expect(history.hasInAppEntryBefore("redirected")).toBe(false);
    expect(history.hasInAppEntryBefore("a-with-query")).toBe(true);
  });

  it("keeps what it learnt when the user moves back and forward", () => {
    const history = createInAppHistory();
    history.record(NavigationType.Pop, "default");
    history.record(NavigationType.Push, "a");
    history.record(NavigationType.Pop, "default");
    history.record(NavigationType.Pop, "a");
    expect(history.hasInAppEntryBefore("a")).toBe(true);
    expect(history.hasInAppEntryBefore("default")).toBe(false);
  });

  it("is unaffected by the same navigation being recorded twice", () => {
    const history = createInAppHistory();
    history.record(NavigationType.Pop, "default");
    history.record(NavigationType.Replace, "b");
    history.record(NavigationType.Replace, "b");
    expect(history.hasInAppEntryBefore("b")).toBe(false);
  });
});

function DetailPage() {
  const back = useBackTo("/list");
  const navigate = useNavigate();
  return (
    <>
      <h1>Detail</h1>
      <button type="button" onClick={back}>
        Back
      </button>
      <button type="button" onClick={() => navigate("?tab=reviews", { replace: true })}>
        Reviews tab
      </button>
    </>
  );
}

function renderRoutes(initialPath: string) {
  const router = createMemoryRouter(
    [
      {
        element: <RootLayout />,
        children: [
          {
            path: "/list",
            element: (
              <>
                <h1>List</h1>
                <Link to="/detail">Open detail</Link>
              </>
            ),
          },
          { path: "/detail", element: <DetailPage /> },
          { path: "/old-detail", element: <Navigate to="/detail" replace /> },
          { path: "/elsewhere", element: <h1>Elsewhere</h1> },
        ],
      },
    ],
    { initialEntries: ["/elsewhere", initialPath], initialIndex: 1, future: routerFutureFlags },
  );
  render(<RouterProvider router={router} future={{ v7_startTransition: true }} />);
  return { router, user: userEvent.setup() };
}

describe("useBackTo", () => {
  it("goes back when the previous page is part of the app", async () => {
    const { router, user } = renderRoutes("/list");
    await user.click(screen.getByRole("link", { name: "Open detail" }));

    await user.click(await screen.findByRole("button", { name: "Back" }));

    expect(await screen.findByRole("heading", { name: "List" })).toBeVisible();
    expect(router.state.historyAction).toBe("POP");
  });

  it("opens the fallback when the page was opened straight from a link, instead of leaving the app", async () => {
    const { router, user } = renderRoutes("/detail");

    await user.click(await screen.findByRole("button", { name: "Back" }));

    expect(await screen.findByRole("heading", { name: "List" })).toBeVisible();
    expect(router.state.historyAction).toBe("PUSH");
  });

  it("opens the fallback after a redirect on arrival, which replaced the entry and added nothing before it", async () => {
    const { router, user } = renderRoutes("/old-detail");

    await user.click(await screen.findByRole("button", { name: "Back" }));

    expect(await screen.findByRole("heading", { name: "List" })).toBeVisible();
    expect(router.state.historyAction).toBe("PUSH");
  });

  it("still goes back after the page replaced its own query string", async () => {
    const { router, user } = renderRoutes("/list");
    await user.click(screen.getByRole("link", { name: "Open detail" }));
    await user.click(await screen.findByRole("button", { name: "Reviews tab" }));

    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByRole("heading", { name: "List" })).toBeVisible();
    expect(router.state.historyAction).toBe("POP");
  });

  it("uses the fallback outside the app’s root layout, where nothing is recorded", async () => {
    const router = createMemoryRouter(
      [
        { path: "/detail", element: <DetailPage /> },
        { path: "/list", element: <h1>List</h1> },
      ],
      { initialEntries: ["/list", "/detail"], initialIndex: 1, future: routerFutureFlags },
    );
    render(<RouterProvider router={router} future={{ v7_startTransition: true }} />);

    await userEvent.setup().click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByRole("heading", { name: "List" })).toBeVisible();
    expect(router.state.historyAction).toBe("PUSH");
  });
});
