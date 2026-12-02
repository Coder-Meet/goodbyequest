/**
 * Helpers for the course page's tests: open a course in the whole app (real router, shell, term gate
 * and demo backend), hold or replace a backend answer, and record what the page asked for. Only
 * tests import this.
 */
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { onTestFinished } from "vitest";
import { pageLoaders } from "@/app/pages";
import type { RawCourse, RawCourseProfessor, RawReview, RawSeatInfo, RawSection } from "@/demo/contract";
import { internalServerError } from "@/demo/handlers/http";
import { buildCourse } from "@/test/factories";
import { renderWithProviders, type RenderWithProvidersOptions } from "@/test/render";
import { server } from "@/test/server";

export const CS_341 = "/app/courses/CS%20341";

/**
 * Loads the lazy chunks these tests open (the shell, the course page, the explorer) before a file's
 * first test. Under load, transforming them cold took longer than a test's 5 seconds, and that time
 * belongs to no test. Pass it to `beforeAll` with a timeout of its own.
 */
export function loadPageChunks(): Promise<unknown> {
  return Promise.all([import("@/shell/AppRoute"), pageLoaders.courseDetail(), pageLoaders.courses()]);
}

/** The time `loadPageChunks` may take on a loaded machine. */
export const LOAD_PAGE_CHUNKS_TIMEOUT = 60_000;

/** Opens a page of the app at `route`, signed in, in the demo backend's scenario. */
export function openCourse(route: string = CS_341, options: Omit<RenderWithProvidersOptions, "route"> = {}) {
  return renderWithProviders({ ...options, route });
}

/** Waits until a course page has its data on screen: its UW Flow link is the one thing every course shows. */
export function findLoadedCourse(code: string) {
  return screen.findByRole("link", { name: `${code} on UW Flow (opens in a new tab)` });
}

/** GET /api/courses/{id}/detail as the backend sends it. */
interface RawDetail {
  course: RawCourse;
  professors: RawCourseProfessor[];
  reviews: RawReview[];
  related_courses: RawCourse[];
  sections: RawSection[];
}

/** Answers the course page's detail request with CS 341 as the factories build it, changed as given. */
export function answerDetail({ course = {}, ...rest }: Partial<Omit<RawDetail, "course">> & { course?: Partial<RawCourse> } = {}) {
  const body: RawDetail = { course: buildCourse(course), professors: [], reviews: [], related_courses: [], sections: [], ...rest };
  server.use(http.get("*/api/courses/:courseId/detail", () => HttpResponse.json(body)));
}

/** A promise the test settles by hand, to hold a request in flight. */
export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Every request the app sends from now until the test ends, as "GET /api/courses/CS%20341/detail?term=1271". */
export function recordRequests(): string[] {
  const requests: string[] = [];
  const record = ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
  };
  server.events.on("request:start", record);
  onTestFinished(() => {
    server.events.removeListener("request:start", record);
  });
  return requests;
}

/** The JSON body of the next request whose method and path match, sent from now on. */
export function nextRequestBody(method: string, path: RegExp): Promise<unknown> {
  return new Promise((resolve) => {
    const listen = ({ request }: { request: Request }) => {
      if (request.method !== method || !path.test(new URL(request.url).pathname)) return;
      server.events.removeListener("request:start", listen);
      void request.clone().json().then(resolve);
    };
    server.events.on("request:start", listen);
    onTestFinished(() => {
      server.events.removeListener("request:start", listen);
    });
  });
}

/** Requests to one of a course's endpoints ("detail", "seats"), from a list `recordRequests` filled. */
export const requestsTo = (requests: readonly string[], endpoint: "detail" | "seats") =>
  requests.filter((request) => new RegExp(`^GET /api/courses/[^/]+/${endpoint}\\?`).test(request));

/** GET /api/courses/{id}/seats as the backend sends it. */
interface RawSeatsAnswer {
  course_id: string;
  sections: RawSeatInfo[];
  source: string;
  data_age_seconds: number | null;
  last_refreshed: string | null;
}

/** Answers a course's live-seats request with `body`, after `wait` when given. */
export function answerSeats(body: RawSeatsAnswer, wait?: Promise<void>) {
  server.use(
    http.get("*/api/courses/:courseId/seats", async () => {
      if (wait !== undefined) await wait;
      return HttpResponse.json(body);
    }),
  );
}

/** Answers a live-seats request with the backend's plain-text 500: any course's, or only `courseId`'s, after `wait` when given. */
export function failSeats({ courseId, wait }: { courseId?: string; wait?: Promise<void> } = {}) {
  server.use(
    http.get("*/api/courses/:courseId/seats", async ({ params }) => {
      if (courseId !== undefined && params.courseId !== courseId) return undefined;
      if (wait !== undefined) await wait;
      return internalServerError();
    }),
  );
}

/** One seat count as the seats endpoint sends it. */
export const seat = (classNumber: number, enrolled: number, capacity: number): RawSeatInfo => ({
  class_number: classNumber,
  enrolled,
  capacity,
  waitlist: 0,
  waitlist_capacity: 0,
  is_closed: false,
});
