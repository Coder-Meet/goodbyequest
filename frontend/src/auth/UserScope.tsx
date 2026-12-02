import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useLayoutEffect, useReducer } from "react";
import { FullPageLoader } from "@/app/FullPageLoader";
import { getStoreUser, setStoreUser } from "@/stores/createUserStore";

/** Whose data each query cache holds. A cache that has never been scoped holds nobody's. */
const cacheOwners = new WeakMap<QueryClient, string>();

function isScopedTo(queryClient: QueryClient, userId: string): boolean {
  return getStoreUser() === userId && cacheOwners.get(queryClient) === userId;
}

function scopeTo(queryClient: QueryClient, userId: string): void {
  if (cacheOwners.get(queryClient) !== userId) {
    queryClient.clear();
    cacheOwners.set(queryClient, userId);
  }
  setStoreUser(userId);
}

interface UserScopeProps {
  userId: string;
  children: ReactNode;
}

/**
 * Renders its children only once the per-user stores and the query cache hold `userId`'s data
 * (G-15). When the user changes, even straight from one account to another without a sign-out in
 * between, the cache is cleared and the stores are reloaded before any page renders, and the
 * loader shown meanwhile means every page mounts afresh. The same holds when the same user's
 * session comes back after loading: the cache is kept, but the stores are reloaded first. The
 * switch happens in a layout effect, so the loader is never painted.
 */
export function UserScope({ userId, children }: UserScopeProps) {
  const queryClient = useQueryClient();
  // Module state read during render. It changes in layout effects (here and in
  // AuthContextProvider), which finish before the next render, and at sign-out, which then
  // navigates away from these pages.
  const scoped = isScopedTo(queryClient, userId);
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  useLayoutEffect(() => {
    if (scoped) return;
    scopeTo(queryClient, userId);
    rerender();
  }, [scoped, queryClient, userId]);

  return scoped ? children : <FullPageLoader />;
}
