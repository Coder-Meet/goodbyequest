import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { useLocation, useNavigate, useRouteError } from "react-router-dom";
import { useBackTo } from "@/shell/useBackTo";
import { isChunkLoadError } from "./errorInfo";
import { reloadPage } from "./reload";
import { routes } from "./routes";

/** Logs what a route's error element caught. The screen only shows it collapsed. */
export function useLogRouteError(error: unknown): void {
  useEffect(() => {
    console.error("Route error", error);
  }, [error]);
}

export interface RouteErrorActions {
  error: unknown;
  /** The page's code could not be downloaded: only a reload helps. */
  chunkLoadFailed: boolean;
  /** Renders the page again, and lets its failed queries fetch again. */
  tryAgain: () => void;
  goBack: () => void;
  reload: () => void;
}

/** What the in-shell error panel can offer. */
export function useRouteErrorActions(): RouteErrorActions {
  const error = useRouteError();
  const location = useLocation();
  const navigate = useNavigate();
  const { reset: resetQueryErrors } = useQueryErrorResetBoundary();
  const goBack = useBackTo(routes.chat());
  useLogRouteError(error);

  const tryAgain = useCallback(() => {
    resetQueryErrors();
    // React Router clears a route's error when the location changes. Navigating to the same URL
    // gives a new location without adding a history entry; the page's state is carried over.
    const state: unknown = location.state;
    navigate(location, { replace: true, state });
  }, [resetQueryErrors, navigate, location]);

  return { error, chunkLoadFailed: isChunkLoadError(error), tryAgain, goBack, reload: reloadPage };
}
