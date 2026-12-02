import { createPath, type Location, useNavigation } from "react-router-dom";
import { LoaderSlowNotice, PlainLoaderScreen, SlowLoadSeconds } from "@/app/FullPageLoader";
import type { LoaderFrameProps } from "@/app/loaderFrame";
import { plainButton } from "@/app/plainButton";
import { routes } from "@/app/routes";

/**
 * Where the 10-second link goes: sign-in, with its way back, when that is where the router is
 * heading ("Sign in again", G-09); the home page otherwise. Never the pending location as such: a
 * Back press meanwhile can make that a guarded /app page.
 */
function wayOut(pending: Location | undefined): { href: string; label: string } {
  if (pending !== undefined && pending.pathname === routes.auth()) return { href: createPath(pending), label: "Go to sign in" };
  return { href: routes.landing(), label: "Go to the home page" };
}

/**
 * The loader between the end of a session and the page the sign-out is heading to (SH-10): the
 * home page after Sign out, or sign-in after "Sign in again". The shell has gone with the session,
 * and that page's code may still be on its way. Plain, with no navigation: a link into /app here
 * would cancel the trip and leave the student on a guarded page with nobody signed in. After 10
 * seconds it offers the destination as a fresh page load, which does not wait on this app's router.
 */
export function SigningOutScreen({ slow }: LoaderFrameProps) {
  const way = wayOut(useNavigation().location);
  return (
    <PlainLoaderScreen status="Signing out…">
      {slow && (
        <LoaderSlowNotice
          actions={
            <a href={way.href} className={plainButton.primary}>
              {way.label}
            </a>
          }
        >
          Still signing out after <SlowLoadSeconds /> seconds. The connection may be slow.
        </LoaderSlowNotice>
      )}
    </PlainLoaderScreen>
  );
}
