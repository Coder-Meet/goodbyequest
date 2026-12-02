import type { QueryClient } from "@tanstack/react-query";

/**
 * A value that lives as long as one query client: one per `ApiProvider` in the app, and a fresh
 * one in every test. Used for coordination state that is not server data (the sections limiter,
 * the default-schedule guard, finished uploads).
 */
export function scopedToQueryClient<T>(create: () => T): (queryClient: QueryClient) => T {
  const values = new WeakMap<QueryClient, T>();
  return (queryClient) => {
    const existing = values.get(queryClient);
    if (existing !== undefined) return existing;
    const value = create();
    values.set(queryClient, value);
    return value;
  };
}
