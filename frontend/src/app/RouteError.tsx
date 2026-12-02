import { useContext } from "react";
import { useRouteError } from "react-router-dom";
import { usePageName } from "@/shell/usePageName";
import { ErrorScreen } from "./ErrorScreen";
import { InShellScreensContext } from "./inShellScreens";
import { useLogRouteError, useRouteErrorActions } from "./useRouteErrorActions";

/**
 * Error element inside the app shell: a page that crashed, or whose code could not be downloaded,
 * is replaced in place while the navigation stays usable (G-19, SH-14). The shell draws the panel;
 * it is always there, as this element only renders inside it. Without it, the full crash screen.
 */
export function RouteError() {
  const actions = useRouteErrorActions();
  const pageName = usePageName();
  const screens = useContext(InShellScreensContext);
  return screens === null ? <ErrorScreen error={actions.error} /> : <screens.RouteError pageName={pageName} {...actions} />;
}

/** Error element at the top of the route tree, outside the shell: the full crash screen. */
export function RootRouteError() {
  const error = useRouteError();
  useLogRouteError(error);
  return <ErrorScreen error={error} />;
}
