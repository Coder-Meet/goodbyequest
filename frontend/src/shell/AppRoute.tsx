import { type ReactNode, useCallback, useContext, useState } from "react";
import { LoaderFrameContext } from "@/app/loaderFrame";
import { RequireAuth } from "@/auth/RequireAuth";
import { SignOutGuardContext } from "@/auth/signOutGuard";
import { AppShell } from "./AppShell";
import { ShellLoadingFrame } from "./ShellLoadingFrame";
import { SigningOutScreen } from "./SigningOutScreen";

/**
 * The `/app` layout route: signed-in users get the shell, everyone else is sent to sign in. The
 * guard's loader is drawn in the shell's frame while the session is checked, and as a plain
 * "Signing out…" screen once a sign-out has ended the session and is on its way to the home page
 * or to sign-in.
 */
export function Component() {
  const [signingOut, setSigningOut] = useState(false);
  return (
    <LoaderFrameContext.Provider value={signingOut ? SigningOutScreen : ShellLoadingFrame}>
      <RequireAuth>
        <ReportSignOut onChange={setSigningOut}>
          <AppShell />
        </ReportSignOut>
      </RequireAuth>
    </LoaderFrameContext.Provider>
  );
}

/**
 * Passes RequireAuth's sign-out guard on to the shell unchanged, and also tells this route when a
 * sign-out starts or fails, since RequireAuth shows the same loader for "checking" and "leaving".
 */
function ReportSignOut({ onChange, children }: { onChange: (signingOut: boolean) => void; children: ReactNode }) {
  const guard = useContext(SignOutGuardContext);
  const report = useCallback(
    (leaving: boolean) => {
      onChange(leaving);
      guard?.(leaving);
    },
    [onChange, guard],
  );
  return <SignOutGuardContext.Provider value={report}>{children}</SignOutGuardContext.Provider>;
}
