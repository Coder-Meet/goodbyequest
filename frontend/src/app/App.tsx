import type { QueryClient } from "@tanstack/react-query";
import { RouterProvider, type RouterProviderProps } from "react-router-dom";
import { ApiProvider, useOnUnauthorized } from "@/api/ApiProvider";
import { reportSessionExpired } from "@/auth/sessionExpiry";
import type { AuthProviderComponent } from "@/auth/types";
import { ThemeProvider } from "@/lib/theme";
import { AppToaster } from "./AppToaster";
import { OfflineBanner } from "./OfflineBanner";
import { Telemetry } from "./Telemetry";

export type AppRouter = RouterProviderProps["router"];

export interface AppProps {
  /** Clerk in a live build, the fake in a demo build and in tests. */
  AuthProvider: AuthProviderComponent;
  router: AppRouter;
  /** Absolute origin of the API (`VITE_API_URL`). Left out, the app calls same-origin `/api`. */
  apiBaseUrl?: string;
  /** Tests pass a fresh client per render. */
  queryClient?: QueryClient;
}

/**
 * Passes the API client's "the session was refused even with a fresh token" on to the
 * session-expired dialog in the shell (G-09). The auth code does not depend on the API layer, so
 * the two meet here.
 */
function SessionExpiryReporter() {
  useOnUnauthorized(reportSessionExpired);
  return null;
}

/**
 * The provider tree, outermost first: theme, session, data, then the router and the app-wide
 * overlays. The API client sits below the session so it always has the current token. No
 * behaviour lives here.
 */
export function App({ AuthProvider, router, apiBaseUrl, queryClient }: AppProps) {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ApiProvider queryClient={queryClient} baseUrl={apiBaseUrl}>
          <SessionExpiryReporter />
          <RouterProvider router={router} future={{ v7_startTransition: true }} />
          <OfflineBanner />
          <AppToaster />
          <Telemetry />
        </ApiProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
