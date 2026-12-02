import { createContext } from "react";

/**
 * Provided by RequireAuth to the pages it guards. A deliberate sign-out sets it before ending the
 * session, so that "signed out" is expected: RequireAuth then waits for the sign-out to navigate
 * instead of sending the student to /auth with the page they just left as the destination.
 */
export const SignOutGuardContext = createContext<((leaving: boolean) => void) | null>(null);
