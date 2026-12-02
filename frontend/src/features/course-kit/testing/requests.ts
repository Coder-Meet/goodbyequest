import { http, HttpResponse, type JsonBodyType } from "msw";
import { server } from "@/test/server";

export interface RecordedRequest {
  url: URL;
  body: unknown;
}

/**
 * Records every request to a route and lets the demo backend answer it as usual (a resolver that
 * returns nothing hands the request on to the next handler).
 */
export function recordRequests(method: "get" | "post" | "delete", path: string): RecordedRequest[] {
  const recorded: RecordedRequest[] = [];
  server.use(
    http[method](path, async ({ request }) => {
      const text = await request.clone().text();
      recorded.push({ url: new URL(request.url), body: text === "" ? undefined : (JSON.parse(text) as unknown) });
    }),
  );
  return recorded;
}

/** Answers a route with a fixed JSON response instead of the demo backend. */
export function answer(method: "get" | "post", path: string, body: JsonBodyType, status = 200): void {
  server.use(http[method](path, () => HttpResponse.json(body, { status })));
}

/** The backend's refusal of a section that is not in the term (schedules.py, watchlist add). */
export function termMismatchBody(sectionId: number, courseId: string) {
  return {
    detail: {
      error: "term_mismatch",
      message: "That section isn’t offered in this term (1271), so it can’t be watched.",
      term: "1271",
      course_id: courseId,
      section_id: sectionId,
    },
  };
}
