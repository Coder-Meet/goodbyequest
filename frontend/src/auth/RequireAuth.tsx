import { type ReactNode, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { FullPageLoader } from "@/app/FullPageLoader";
import { useSession } from "./AuthContext";
import { signInPathFor } from "./returnTo";
import { SignOutGuardContext } from "./signOutGuard";
import { UserScope } from "./UserScope";

/**
 * Guards the /app pages (SH-01). Signed in: the pages, scoped to the user. Signed out: to /auth,
 * replacing the history entry, with the current page as the destination after sign-in (AU-27).
 * Otherwise (the session is loading, or a sign-out is navigating away) the full-page loader.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, user } = useSession();
  const location = useLocation();
  const [leaving, setLeaving] = useState(false);

  if (status === "signedIn" && user !== null) {
    return (
      <SignOutGuardContext.Provider value={setLeaving}>
        <UserScope userId={user.id}>
          {children}
        </UserScope>
      </SignOutGuardContext.Provider>
    );
  }
  // "signedIn" without a user is a provider still filling in the user: treated as loading.
  if (status !== "signedOut" || leaving) return <FullPageLoader />;
  return <Navigate to={signInPathFor(location)} replace />;
}
