type Listener = () => void;

const listeners = new Set<Listener>();

/**
 * For the API client's `onUnauthorized`: a request was still refused after one retry with a fresh
 * token (G-09). Opens the session-expired dialog if one is mounted; with none mounted (nobody is
 * signed in) the report is dropped, so it cannot surface after the next sign-in.
 */
export function reportSessionExpired(): void {
  for (const listener of [...listeners]) listener();
}

/** Subscribes to `reportSessionExpired`. Returns the unsubscribe function. */
export function onSessionExpired(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
