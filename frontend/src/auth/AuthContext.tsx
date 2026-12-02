import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect } from "react";
import { setStoreUser } from "@/stores/createUserStore";
import { runLegacyMigration } from "@/stores/legacyMigration";
import type { AuthContextValue } from "./types";

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthContextProviderProps {
  value: AuthContextValue;
  children: ReactNode;
}

/**
 * Publishes the session. Every auth provider (Clerk, demo) renders this at the root of the app,
 * so the per-user stores follow the signed-in user whichever provider is mounted. Mounting it is
 * also app start, when the old app's shared chat blob is deleted (G-17, D5).
 */
export function AuthContextProvider({ value, children }: AuthContextProviderProps) {
  const userId = value.user?.id ?? null;

  useEffect(() => {
    runLegacyMigration();
  }, []);

  // A layout effect, so the stores hold the new user's data before the browser paints. RequireAuth
  // additionally holds the /app pages back until the stores and the query cache match the user.
  useLayoutEffect(() => {
    setStoreUser(userId);
  }, [userId]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** The current session. Throws outside an auth provider, which is a wiring mistake. */
export function useSession(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error("useSession() needs an auth provider above it in the tree.");
  return value;
}
