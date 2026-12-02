import { ApiError } from "./errors";

interface Limiter {
  /**
   * Runs `task` once fewer than the limit are running. A task still waiting when `signal` aborts
   * never starts, and the returned promise rejects with an `aborted` ApiError.
   */
  run: <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>;
}

/** At most `limit` tasks at once; the rest wait their turn in the order they asked. */
export function createLimiter(limit: number): Limiter {
  let running = 0;
  const waiting: (() => void)[] = [];

  const acquire = (signal: AbortSignal | undefined) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted === true) {
        reject(new ApiError({ kind: "aborted" }));
        return;
      }
      if (running < limit) {
        running += 1;
        resolve();
        return;
      }
      const onAbort = () => {
        waiting.splice(waiting.indexOf(start), 1);
        reject(new ApiError({ kind: "aborted" }));
      };
      const start = () => {
        signal?.removeEventListener("abort", onAbort);
        running += 1;
        resolve();
      };
      waiting.push(start);
      signal?.addEventListener("abort", onAbort, { once: true });
    });

  const release = () => {
    running -= 1;
    waiting.shift()?.();
  };

  return {
    run: async (task, signal) => {
      await acquire(signal);
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}
