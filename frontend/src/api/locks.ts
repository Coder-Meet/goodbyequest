/**
 * Runs `task` while holding the named lock in every tab of this origin (the Web Locks API), so
 * two tabs cannot do the same one-off write at once. Where the API is missing (old browsers,
 * jsdom) the task runs unguarded; callers keep their own in-tab guard for that case.
 */
export function withTabLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || !("locks" in navigator)) return task();
  return navigator.locks.request(name, () => task());
}
