import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createQueryClient } from "./queryClient";

/**
 * What the provider shares with the data hooks. The API client itself is created by
 * `useApiClient` (in its own module), so this provider, which every page loads first, carries
 * no client code.
 */
export interface ApiSettings {
  baseUrl: string;
  fetchImpl: typeof fetch | undefined;
  /** Called when the backend refuses the session even with a freshly minted token. */
  reportUnauthorized: () => void;
  subscribeUnauthorized: (listener: () => void) => () => void;
}

function createSettings(baseUrl: string, fetchImpl: typeof fetch | undefined): ApiSettings {
  const listeners = new Set<() => void>();
  return {
    baseUrl,
    fetchImpl,
    reportUnauthorized: () => {
      for (const listener of listeners) listener();
    },
    subscribeUnauthorized: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const ApiSettingsContext = createContext<ApiSettings | null>(null);

export interface ApiProviderProps {
  children: ReactNode;
  /** Tests pass their own client. The app leaves this out and gets one for its lifetime. Read once, on mount. */
  queryClient?: QueryClient;
  /**
   * Absolute origin of the API, without a trailing slash. Leave it out to call same-origin `/api`
   * (the Vite proxy in development, the Vercel rewrite in production). Read once, on mount.
   */
  baseUrl?: string;
  /** Tests pass a fake fetch. Read once, on mount. */
  fetchImpl?: typeof fetch;
}

/** Everything a component needs to talk to the backend. Render it below the auth provider. */
export function ApiProvider({ children, queryClient, baseUrl, fetchImpl }: ApiProviderProps) {
  const [client] = useState(() => queryClient ?? createQueryClient());
  const [settings] = useState(() => createSettings(baseUrl ?? window.location.origin, fetchImpl));
  return (
    <QueryClientProvider client={client}>
      <ApiSettingsContext.Provider value={settings}>{children}</ApiSettingsContext.Provider>
    </QueryClientProvider>
  );
}

export function useApiSettings(): ApiSettings {
  const settings = useContext(ApiSettingsContext);
  if (settings === null) throw new Error("The data layer needs an ApiProvider above it in the tree.");
  return settings;
}

/**
 * Calls `handler` when the backend refuses the session even with a freshly minted token. The
 * client reports that once until a request succeeds again, so this fires once per expiry (G-09);
 * the session-expired dialog listens here.
 */
export function useOnUnauthorized(handler: () => void): void {
  const settings = useApiSettings();
  const latestHandler = useRef(handler);
  useLayoutEffect(() => {
    latestHandler.current = handler;
  });
  useEffect(() => settings.subscribeUnauthorized(() => latestHandler.current()), [settings]);
}
