import type { ComponentType, ReactNode } from "react";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

/** What the app knows about the session. Clerk and the demo fake both implement exactly this. */
export interface AuthContextValue {
  status: "loading" | "signedOut" | "signedIn";
  user: AuthUser | null;
  getToken: (opts?: { forceRefresh?: boolean }) => Promise<string | null>;
  signOut: () => Promise<void>;
}

/** A component that supplies `AuthContextValue` to everything below it. */
export type AuthProviderComponent = ComponentType<{ children: ReactNode }>;
