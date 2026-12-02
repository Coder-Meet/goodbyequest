import type { ReactNode } from "react";
import type { ClerkRouterNavigation } from "@/auth/clerk/ClerkAuthProvider";
import type { AuthProviderComponent } from "@/auth/types";
import type { EnvResult } from "@/config/env";
import { App, type AppRouter } from "./App";
import { ErrorScreen } from "./ErrorScreen";

export interface BootOptions {
  /**
   * Set only in a demo build: starts demo mode and returns the fake auth provider. Null in every
   * other build, where the live auth provider is built from the environment instead.
   */
  startDemo: (() => Promise<{ AuthProvider: AuthProviderComponent }>) | null;
  readEnv: () => EnvResult;
  createLiveAuthProvider: (publishableKey: string, navigation: ClerkRouterNavigation) => AuthProviderComponent;
  createRouter: () => AppRouter;
}

/**
 * The router's own navigation, for redirects Clerk starts itself (a sign-out in another tab), so
 * they stay inside the single-page app instead of reloading it. The auth provider sits above the
 * router, so it cannot use the router's hooks.
 */
function routerNavigation(router: AppRouter): ClerkRouterNavigation {
  return {
    push: (to) => void router.navigate(to),
    replace: (to) => void router.navigate(to, { replace: true }),
  };
}

/**
 * Decides what the page shows first: the app with the right auth provider, the configuration
 * screen when the build's settings are wrong (G-20), or the crash screen when demo mode refuses to
 * start. Never rejects, so the page is never left blank.
 */
export async function bootScreen({ startDemo, readEnv, createLiveAuthProvider, createRouter }: BootOptions): Promise<ReactNode> {
  try {
    if (startDemo !== null) {
      // Demo builds always call same-origin /api, which the mock service worker answers.
      const { AuthProvider } = await startDemo();
      return <App AuthProvider={AuthProvider} router={createRouter()} />;
    }
    const env = readEnv();
    if (!env.ok) {
      // Loaded only here: a correctly configured build never draws it, and it is not in the first load.
      const { ConfigurationError } = await import("./ConfigurationError");
      return <ConfigurationError problems={env.problems} />;
    }
    const { clerkPublishableKey, apiBaseUrl } = env.env;
    const router = createRouter();
    return (
      <App
        AuthProvider={createLiveAuthProvider(clerkPublishableKey, routerNavigation(router))}
        router={router}
        apiBaseUrl={apiBaseUrl === "" ? undefined : apiBaseUrl}
      />
    );
  } catch (error) {
    console.error("The app could not start", error);
    return <ErrorScreen error={error} />;
  }
}
