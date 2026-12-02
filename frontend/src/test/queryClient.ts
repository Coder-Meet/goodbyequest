import type { QueryClient } from "@tanstack/react-query";
import { createQueryClient } from "@/api/queryClient";

/**
 * The app's query client, except that failed queries are not retried: a test sees the first error
 * instead of waiting through back-off. Kept apart from render.tsx, which imports the whole app, so
 * the data layer's own tests can use it too.
 */
export function createTestQueryClient(): QueryClient {
  const client = createQueryClient();
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, retry: false } });
  return client;
}
