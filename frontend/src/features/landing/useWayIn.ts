import { routes } from "@/app/routes";
import { useSession } from "@/auth/AuthContext";

interface WayIn {
  signedIn: boolean;
  /** Sign-in for a visitor; the app for someone already signed in (LA-01, LA-03). */
  href: string;
}

/**
 * Where the page's ways in lead. Null while the session is still loading, so the top line can hold
 * a neutral space instead of showing "Sign in" and then swapping it for "Go to app" (LA-02).
 */
export function useWayIn(): WayIn | null {
  const { status } = useSession();
  if (status === "loading") return null;
  return status === "signedIn" ? { signedIn: true, href: routes.chat() } : { signedIn: false, href: routes.auth() };
}

/** Where the page's action ("Plan Winter 2027") leads. While the session loads, sign-in, which forwards a signed-in student. */
export function useActionHref(): string {
  return useWayIn()?.href ?? routes.auth();
}
