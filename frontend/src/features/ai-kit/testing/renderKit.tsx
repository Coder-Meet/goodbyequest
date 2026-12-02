import { render, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { ApiProvider } from "@/api/ApiProvider";
import { Toaster } from "@/components/ui/sonner";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import { setDemoSession } from "@/demo/demoSession";
import { DEFAULT_SCENARIO, type Scenario } from "@/demo/scenarios";
import { ThemeProvider } from "@/lib/theme";
import { createTestQueryClient } from "@/test/queryClient";
import { demoBackend } from "@/test/server";

/** The app runs with React Router's v7 behaviour switched on (`src/app/router.tsx`); so does this router. */
const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

/**
 * The providers a page gives the kit, without a page: a router (the kit links to other pages), the
 * signed-in demo student (so the per-user stores are theirs), the data layer on a retry-free query
 * client, the demo backend in the given scenario, and the toaster. Tests override single routes with
 * `server.use(...)`.
 */
export function kitWrapper({ scenario = DEFAULT_SCENARIO }: { scenario?: Scenario } = {}) {
  demoBackend.reset(scenario);
  setDemoSession("signedIn");
  const queryClient = createTestQueryClient();
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={["/app/chat"]} future={ROUTER_FUTURE}>
        <ThemeProvider>
          <DemoAuthProvider>
            <ApiProvider queryClient={queryClient}>
              {children}
              <Toaster />
            </ApiProvider>
          </DemoAuthProvider>
        </ThemeProvider>
      </MemoryRouter>
    );
  }
  return { wrapper: Wrapper, queryClient };
}

type KitRender = RenderResult & { queryClient: QueryClient; user: UserEvent };

export function renderKit(ui: ReactElement, options: { scenario?: Scenario } = {}): KitRender {
  const { wrapper, queryClient } = kitWrapper(options);
  const user = userEvent.setup();
  return Object.assign(render(ui, { wrapper }), { queryClient, user });
}
