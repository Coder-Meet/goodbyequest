/**
 * Mounts kit components the way pages will: the demo session, the data layer's provider with a
 * query client that does not retry, a memory router, and the shared demo backend behind MSW (the
 * same handlers every test and demo build use). Only the kit's tests import this.
 */
import type { QueryClient } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactElement } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { vi } from "vitest";
import { ApiProvider, type Term } from "@/api";
import { routerFutureFlags } from "@/app/router";
import type { DemoBackend } from "@/demo/backend";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import type { Scenario } from "@/demo/scenarios";
import { notify } from "@/lib/notify";
import { createTestQueryClient } from "@/test/queryClient";
import { demoBackend } from "@/test/server";

export const WINTER_2027: Term = { code: "1271", label: "Winter 2027", isDefault: true };

/** Prints the router's address, so a test can see where a link or a toast action went. */
function Address() {
  const location = useLocation();
  return <output data-testid="address">{`${location.pathname}${location.search}`}</output>;
}

export interface RenderKitResult extends RenderResult {
  user: UserEvent;
  queryClient: QueryClient;
  backend: DemoBackend;
  address: () => string;
}

export interface RenderKitOptions {
  scenario?: Scenario;
  route?: string;
  /** Changes the freshly seeded backend data before anything is fetched. */
  prepare?: (backend: DemoBackend) => void;
}

export function renderKit(ui: ReactElement, { scenario = "default", route = "/app/courses", prepare }: RenderKitOptions = {}): RenderKitResult {
  demoBackend.reset(scenario);
  prepare?.(demoBackend);
  const queryClient = createTestQueryClient();
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <>
            {ui}
            <Address />
          </>
        ),
      },
    ],
    { initialEntries: [route], future: routerFutureFlags },
  );
  const result = render(
    <DemoAuthProvider>
      <ApiProvider queryClient={queryClient}>
        <RouterProvider router={router} future={{ v7_startTransition: true }} />
      </ApiProvider>
    </DemoAuthProvider>,
  );
  return {
    ...result,
    user: userEvent.setup(),
    queryClient,
    backend: demoBackend,
    address: () => result.getByTestId("address").textContent ?? "",
  };
}

/** Stands in for the toaster: each level records what it was asked to show, and shows nothing. */
export function spyOnToasts() {
  return {
    success: vi.spyOn(notify, "success").mockImplementation(() => undefined),
    info: vi.spyOn(notify, "info").mockImplementation(() => undefined),
    warning: vi.spyOn(notify, "warning").mockImplementation(() => undefined),
    error: vi.spyOn(notify, "error").mockImplementation(() => undefined),
  };
}

