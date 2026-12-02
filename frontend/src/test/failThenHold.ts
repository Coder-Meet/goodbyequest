import { http, HttpResponse } from "msw";
import { server } from "./server";

/**
 * Answers the first GET to `route` with a plain-text 500, and holds the next one until `release()`,
 * then lets it through to the demo backend: the shape of a failure whose Retry is still on its way.
 */
export function failThenHold(route: string): { release: () => void } {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failed = false;
  server.use(
    http.get(route, async () => {
      if (!failed) {
        failed = true;
        return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }
      await held;
      return undefined;
    }),
  );
  return { release: () => release() };
}
