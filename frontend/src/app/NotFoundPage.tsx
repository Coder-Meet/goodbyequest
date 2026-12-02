import { lazy, Suspense, useContext } from "react";
import { useLocation } from "react-router-dom";
import { FullPageLoader } from "./FullPageLoader";
import { InShellScreensContext } from "./inShellScreens";

export interface NotFoundPageProps {
  /**
   * "site" for the public 404, which leads to the landing page. "app" inside the app shell, which
   * leads to the chat and renders no `<main>` of its own (the shell has it).
   */
  home: "site" | "app";
}

// The router names this page, so it is in the first load of every page. What it draws is not: the
// shell supplies its own 404, and the public one is loaded when an address actually names nothing.
const SiteNotFound = lazy(() => import("./SiteNotFound").then((module) => ({ default: module.SiteNotFound })));

/**
 * 404 (SH-12, SH-13; DESIGN-SPEC f and m.8). Inside the shell, the shell's own screen (see
 * inShellScreens.ts); elsewhere the public one, with the sign-in page's header.
 */
export function NotFoundPage({ home }: NotFoundPageProps) {
  const { pathname } = useLocation();
  const screens = useContext(InShellScreensContext);
  if (home === "app" && screens !== null) return <screens.NotFound address={pathname} />;
  return (
    <Suspense fallback={<FullPageLoader />}>
      <SiteNotFound address={pathname} />
    </Suspense>
  );
}
