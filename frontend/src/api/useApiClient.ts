import { useLayoutEffect } from "react";
import { useSession } from "@/auth/AuthContext";
import { type ApiSettings, useApiSettings } from "./ApiProvider";
import { type ApiClient, createApiClient, type TokenGetter } from "./client";

interface SessionClient {
  /** The signed-in user's id, or null while signed out or loading. */
  userId: string | null;
  client: ApiClient;
  /**
   * The latest token getter of that session. The auth provider may hand out a new function for
   * the same session (Clerk's bridge does when its user record updates); the client must not
   * change with it, or the session's single-flight refresh and its one expiry report would split.
   */
  getToken: TokenGetter;
}

/** The current session's client, per provider. A different user (or signing out) replaces it. */
const sessionClients = new WeakMap<ApiSettings, SessionClient>();

function sessionClientFor(settings: ApiSettings, userId: string | null, getToken: TokenGetter): SessionClient {
  const existing = sessionClients.get(settings);
  if (existing !== undefined && existing.userId === userId) return existing;
  const entry: SessionClient = {
    userId,
    getToken,
    client: createApiClient({
      baseUrl: settings.baseUrl,
      getToken: (options) => entry.getToken(options),
      onUnauthorized: settings.reportUnauthorized,
      fetchImpl: settings.fetchImpl,
    }),
  };
  sessionClients.set(settings, entry);
  return entry;
}

/**
 * The API client for the current session: one per provider and signed-in user, so every request
 * of a session shares its token refresh (G-08), and a new session starts clean. The data hooks
 * use it; pages use the hooks. It reads the session here rather than in `ApiProvider`, so the
 * provider itself works without one.
 */
export function useApiClient(): ApiClient {
  const settings = useApiSettings();
  const { user, getToken } = useSession();
  const entry = sessionClientFor(settings, user?.id ?? null, getToken);
  // Requests start from effects and event handlers, which run after this.
  useLayoutEffect(() => {
    entry.getToken = getToken;
  });
  return entry.client;
}
