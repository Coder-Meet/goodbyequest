import { type ComponentType, createContext } from "react";
import type { RouteErrorActions } from "./useRouteErrorActions";

/** The screens the router shows inside the app shell, drawn by the shell itself. */
export interface InShellScreens {
  /** The 404 for an /app address that names nothing (SH-13). */
  NotFound: ComponentType<{ address: string }>;
  /** A page that crashed, or whose code could not be downloaded (G-19, SH-14). */
  RouteError: ComponentType<RouteErrorActions & { pageName: string }>;
}

/**
 * Provided by `AppShell`. The router names `NotFoundPage` and `RouteError`, so they are in the first
 * chunk; the versions drawn inside the shell, with the design-system components, come from here and
 * stay in the shell's chunk.
 */
export const InShellScreensContext = createContext<InShellScreens | null>(null);
