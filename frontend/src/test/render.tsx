import type { QueryClient } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createMemoryRouter } from "react-router-dom";
import { App } from "@/app/App";
import { appRoutes, routerFutureFlags } from "@/app/router";
import type { DemoBackend } from "@/demo/backend";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import { type DemoSessionStatus, setDemoSession } from "@/demo/demoSession";
import { DEFAULT_SCENARIO, type Scenario } from "@/demo/scenarios";
import { createTestQueryClient } from "./queryClient";
import { demoBackend } from "./server";

export interface RenderWithProvidersOptions {
  /** The URL the app opens on. */
  route?: string;
  /** The fake session's state. `loading` holds it there, for the screens shown before auth resolves. */
  auth?: DemoSessionStatus;
  /** The demo backend's scenario (FRONTEND-MAP 5.12), with freshly seeded data. */
  scenario?: Scenario;
}

export interface RenderWithProvidersResult extends RenderResult {
  router: ReturnType<typeof createMemoryRouter>;
  queryClient: QueryClient;
  user: UserEvent;
  /** The demo backend the app is talking to, for reading its data after an action. */
  backend: DemoBackend;
}

/**
 * Mounts the whole app the way main.tsx does (same providers, same route table) on an in-memory
 * router, with the demo auth provider and the demo backend. Each call gets a fresh query client,
 * session and backend data.
 */
export function renderWithProviders({
  route = "/",
  auth = "signedIn",
  scenario = DEFAULT_SCENARIO,
}: RenderWithProvidersOptions = {}): RenderWithProvidersResult {
  demoBackend.reset(scenario);
  setDemoSession(auth);
  const router = createMemoryRouter(appRoutes, { initialEntries: [route], future: routerFutureFlags });
  const queryClient = createTestQueryClient();
  const user = userEvent.setup();

  const result = render(<App AuthProvider={DemoAuthProvider} router={router} queryClient={queryClient} />);
  return { ...result, router, queryClient, user, backend: demoBackend };
}
