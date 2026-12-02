import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import cs479Detail from "@/demo/fixtures/public/course-cs-479-detail.json";
import cs479Seats from "@/demo/fixtures/public/course-cs-479-seats.json";
import econSections from "@/demo/fixtures/public/course-econ-101-sections.json";
import searchDefault from "@/demo/fixtures/public/search-q-cs-default.json";
import { notify } from "@/lib/notify";
import { createQueryClient } from "../queryClient";
import { queryKeys } from "../queryKeys";
import { abortable, createFakeBackend, deferred, json, type RecordedCall, renderDataHook, renderWithData } from "../testing";
import {
  COURSE_PAGE_SIZE,
  type CourseSearchParams,
  DEFAULT_COURSE_SEARCH,
  MAX_CONCURRENT_SECTION_REQUESTS,
  SECTIONS_DWELL_MS,
  toCourseSearchQuery,
  useCatalogueSize,
  useCourseDetail,
  useCourseSearch,
  useCourseSections,
  useLiveSeats,
  useTermSampleSections,
} from "./courses";

const [sampleCourse] = searchDefault.results;
if (sampleCourse === undefined) throw new Error("The search fixture is empty");

/** A search page whose courses are named after the search, so a test can tell searches apart. */
function searchPage(prefix: string, count: number, total: number, offset = 0) {
  return {
    results: Array.from({ length: count }, (_, index) => ({ ...sampleCourse, course_id: `${prefix} ${offset + index}` })),
    total,
  };
}

const search = (q: string, overrides: Partial<CourseSearchParams> = {}): CourseSearchParams => ({ ...DEFAULT_COURSE_SEARCH, q, ...overrides });

afterEach(() => {
  vi.useRealTimers();
});

describe("toCourseSearchQuery", () => {
  it("sends the default search as CO-01 describes it", () => {
    expect(toCourseSearchQuery(DEFAULT_COURSE_SEARCH, "1271")).toEqual({
      q: undefined,
      breadth: undefined,
      min_level: undefined,
      min_rating: undefined,
      rating_metric: undefined,
      sort_by: "reviews",
      offered_term: undefined,
      term: "1271",
      limit: 30,
    });
  });

  it("sends the rating metric only with a minimum rating (CO-09), and every filter that is set (CO-08)", () => {
    expect(toCourseSearchQuery(search(" cs135 ", { ratingMetric: "easy" }), "1271")).toMatchObject({ q: "cs135", rating_metric: undefined });
    expect(
      toCourseSearchQuery(
        search("", { breadth: "Humanities", minLevel: 300, minRating: 4, ratingMetric: "easy", sortBy: "ease", offeredOnly: true }),
        "1271",
      ),
    ).toMatchObject({ breadth: "Humanities", min_level: 300, min_rating: 4, rating_metric: "easy", sort_by: "ease", offered_term: true });
  });
});

describe("useCatalogueSize", () => {
  it("asks for one row of the explorer’s default search in the term and reads the total (the rail’s count, lead ruling 13g)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", () => json(searchPage("CS", 1, 10_950)));
    const { result } = renderDataHook(() => useCatalogueSize("1271"), { backend });
    await waitFor(() => expect(result.current.data).toBe(10_950));
    expect(backend.calls).toHaveLength(1);
    expect(Object.fromEntries(backend.calls[0]?.url.searchParams ?? [])).toEqual({ sort_by: "reviews", term: "1271", limit: "1", offset: "0" });
  });
});

describe("useTermSampleSections (lead ruling 13i)", () => {
  it("reads the sections of the first course the term offers, through the shared sections cache", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", () => json(searchPage("ECON", 1, 1)));
    backend.on("GET", /^\/api\/courses\/ECON%200\/sections$/, () => json(econSections));
    const { result, queryClient } = renderDataHook(() => useTermSampleSections("1271", { enabled: true }), { backend });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.length).toBe(econSections.sections.length);
    expect(Object.fromEntries(backend.calls[0]?.url.searchParams ?? [])).toMatchObject({ offered_term: "true", limit: "1", term: "1271" });
    expect(queryClient.getQueryData(queryKeys.courseSections("ECON 0", "1271"))).toEqual(result.current.data);
  });

  it("answers no sections when the term offers no course, and asks nothing while switched off", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", () => json({ results: [], total: 0 }));
    const off = renderDataHook(() => useTermSampleSections("1271", { enabled: false }), { backend });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(backend.calls).toHaveLength(0);
    const { result } = renderDataHook(() => useTermSampleSections("1271", { enabled: true }), { backend });
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(backend.calls).toHaveLength(1);
  });
});

describe("useCourseSearch", () => {
  /** Each search waits until the test answers it, and fails like fetch when it is cancelled. */
  function scriptedSearch() {
    const backend = createFakeBackend();
    const answers = new Map<string, ReturnType<typeof deferred<Response>>>();
    const keyOf = (call: RecordedCall) => `${call.url.searchParams.get("q") ?? ""}@${call.url.searchParams.get("offset") ?? ""}`;
    backend.on("GET", "/api/courses/search", (call) => {
      const answer = deferred<Response>();
      answers.set(keyOf(call), answer);
      return abortable(call, answer.promise);
    });
    const answer = (q: string, offset: number, body: unknown) => answers.get(`${q}@${offset}`)?.resolve(json(body));
    return { backend, answer };
  }

  it("cancels a superseded search and never shows its results under the new one (CO-03, BUG-09)", async () => {
    const { backend, answer } = scriptedSearch();
    const { result, rerender } = renderDataHook((params: CourseSearchParams) => useCourseSearch(params, "1271"), { backend }, search("cs"));
    await waitFor(() => expect(backend.calls).toHaveLength(1));

    rerender(search("cs 135"));
    await waitFor(() => expect(backend.calls).toHaveLength(2));
    expect(backend.calls[0]?.signal?.aborted).toBe(true);

    answer("cs 135", 0, searchPage("CS135", 1, 1));
    answer("cs", 0, searchPage("CS", 30, 3940));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ courses: [expect.objectContaining({ id: "CS135 0" })], total: 1 });
  });

  it("keeps the previous results on screen, marked as placeholder, while a new search loads (CO-18)", async () => {
    const { backend, answer } = scriptedSearch();
    const { result, rerender } = renderDataHook((params: CourseSearchParams) => useCourseSearch(params, "1271"), { backend }, search("cs"));
    await waitFor(() => expect(backend.calls).toHaveLength(1));
    answer("cs", 0, searchPage("CS", 2, 2));
    await waitFor(() => expect(result.current.data?.total).toBe(2));

    rerender(search("math"));
    await waitFor(() => expect(backend.calls).toHaveLength(2));
    expect(result.current).toMatchObject({ isPlaceholderData: true, isFetching: true, data: { total: 2 } });

    answer("math", 0, searchPage("MATH", 1, 1));
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));
    expect(result.current.data?.courses.map((course) => course.id)).toEqual(["MATH 0"]);
  });

  it("never appends a page requested for an earlier search (CO-14)", async () => {
    const { backend, answer } = scriptedSearch();
    const { result, rerender } = renderDataHook((params: CourseSearchParams) => useCourseSearch(params, "1271"), { backend }, search("cs"));
    await waitFor(() => expect(backend.calls).toHaveLength(1));
    answer("cs", 0, searchPage("CS", COURSE_PAGE_SIZE, 100));
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));

    act(() => {
      void result.current.fetchNextPage();
    });
    await waitFor(() => expect(backend.calls).toHaveLength(2));
    expect(backend.calls[1]?.url.searchParams.get("offset")).toBe("30");

    rerender(search("cs", { sortBy: "code" }));
    await waitFor(() => expect(backend.calls).toHaveLength(3));
    expect(backend.calls[1]?.signal?.aborted).toBe(true);
    answer("cs", 30, searchPage("CS-PAGE-2", COURSE_PAGE_SIZE, 100, 30));
    answer("cs", 0, searchPage("CS-BY-CODE", COURSE_PAGE_SIZE, 100));

    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));
    expect(result.current.data?.courses).toHaveLength(COURSE_PAGE_SIZE);
    expect(result.current.data?.courses.every((course) => course.id.startsWith("CS-BY-CODE"))).toBe(true);
  });

  it("loads more while a full page leaves matches unseen, and stops without an extra empty request (CO-13)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", (call) => {
      const offset = Number(call.url.searchParams.get("offset"));
      return json(searchPage("CS", COURSE_PAGE_SIZE, 60, offset));
    });
    const { result } = renderDataHook(() => useCourseSearch(search("cs"), "1271"), { backend });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.courses).toHaveLength(60));
    expect(result.current.hasNextPage).toBe(false);
    expect(backend.calls).toHaveLength(2);
  });

  it.each([12, 0])(
    "stops loading after a page of %i courses, even when the total says more remain (CO-13)",
    async (count) => {
      const backend = createFakeBackend();
      backend.on("GET", "/api/courses/search", (call) => {
        const offset = Number(call.url.searchParams.get("offset"));
        return json(searchPage("CS", offset === 0 ? COURSE_PAGE_SIZE : count, 100, offset));
      });
      const { result } = renderDataHook(() => useCourseSearch(search("cs"), "1271"), { backend });
      await waitFor(() => expect(result.current.hasNextPage).toBe(true));
      await act(() => result.current.fetchNextPage());
      await waitFor(() => expect(result.current.data?.courses).toHaveLength(COURSE_PAGE_SIZE + count));

      expect(result.current.data?.total).toBe(100);
      expect(result.current.hasNextPage).toBe(false);
      expect(backend.calls).toHaveLength(2);
    },
  );

  it("lists a course that moved between page loads once (no duplicate keys)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", (call) =>
      json(call.url.searchParams.get("offset") === "0" ? searchPage("CS", COURSE_PAGE_SIZE, 59) : searchPage("CS", 29, 59, 29)),
    );
    const { result } = renderDataHook(() => useCourseSearch(search("cs"), "1271"), { backend });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.isFetchingNextPage).toBe(false));
    const ids = result.current.data?.courses.map((course) => course.id) ?? [];
    expect(ids).toHaveLength(58);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("starts a new search when the term changes (the term is in the key)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", () => json(searchPage("CS", 1, 1)));
    const { rerender } = renderDataHook(({ term }: { term: string }) => useCourseSearch(search("cs", { offeredOnly: true }), term), { backend }, {
      term: "1271",
    });
    await waitFor(() => expect(backend.calls).toHaveLength(1));
    rerender({ term: "1275" });
    await waitFor(() => expect(backend.calls).toHaveLength(2));
    expect(backend.calls.map((call) => call.url.searchParams.get("term"))).toEqual(["1271", "1275"]);
  });

  it("reports a failed search as an error, never as no results (CO-17)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/search", () => new Response("Internal Server Error", { status: 500 }));
    const { result } = renderDataHook(() => useCourseSearch(search("cs"), "1271"), { backend });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });
});

describe("useCourseSections (CO-24, CO-25, CO-26)", () => {
  function SectionsCard({ courseId, inView }: { courseId: string; inView: boolean }) {
    useCourseSections(courseId, "1271", { enabled: inView });
    return null;
  }

  it("asks only after the card has been in view for the dwell time", async () => {
    vi.useFakeTimers();
    const backend = createFakeBackend();
    backend.on("GET", /\/sections$/, () => json(econSections));
    const { rerender } = renderWithData(<SectionsCard courseId="ECON 101" inView />, { backend });

    await act(() => vi.advanceTimersByTimeAsync(SECTIONS_DWELL_MS - 100));
    rerender(<SectionsCard courseId="ECON 101" inView={false} />);
    rerender(<SectionsCard courseId="ECON 101" inView />);
    await act(() => vi.advanceTimersByTimeAsync(SECTIONS_DWELL_MS - 100));
    expect(backend.calls).toHaveLength(0);

    await act(() => vi.advanceTimersByTimeAsync(100));
    await vi.waitFor(() => expect(backend.calls).toHaveLength(1));
    expect(backend.calls[0]?.path).toBe("/api/courses/ECON%20101/sections");
    expect(backend.calls[0]?.url.searchParams.get("term")).toBe("1271");
  });

  it("never runs more than four requests at once, however many cards are in view", async () => {
    vi.useFakeTimers();
    const backend = createFakeBackend();
    const pending: ReturnType<typeof deferred<Response>>[] = [];
    let running = 0;
    let mostAtOnce = 0;
    backend.on("GET", /\/sections$/, async () => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      const answer = deferred<Response>();
      pending.push(answer);
      const response = await answer.promise;
      running -= 1;
      return response;
    });
    const courses = Array.from({ length: 10 }, (_, index) => `CS ${100 + index}`);
    renderWithData(
      <>
        {courses.map((courseId) => (
          <SectionsCard key={courseId} courseId={courseId} inView />
        ))}
      </>,
      { backend },
    );

    await act(() => vi.advanceTimersByTimeAsync(SECTIONS_DWELL_MS));
    await vi.waitFor(() => expect(backend.calls).toHaveLength(MAX_CONCURRENT_SECTION_REQUESTS));
    while (backend.calls.length < courses.length || running > 0) {
      const next = pending.shift();
      if (next === undefined) {
        await act(() => vi.advanceTimersByTimeAsync(1));
        continue;
      }
      next.resolve(json(econSections));
      await act(() => vi.advanceTimersByTimeAsync(1));
    }

    expect(backend.calls).toHaveLength(courses.length);
    expect(mostAtOnce).toBe(MAX_CONCURRENT_SECTION_REQUESTS);
  });

  it.each([
    [119_900, 1],
    [120_100, 2],
  ])("treats sections as fresh for the backend’s 120 s window: back in view %i ms after loading, %i request(s) in all", async (age, requests) => {
    vi.useFakeTimers();
    const backend = createFakeBackend();
    backend.on("GET", /\/sections$/, () => json(econSections));
    const { rerender, queryClient } = renderWithData(<SectionsCard courseId="ECON 101" inView />, { backend });
    await act(() => vi.advanceTimersByTimeAsync(SECTIONS_DWELL_MS));
    const state = () => queryClient.getQueryState(queryKeys.courseSections("ECON 101", "1271"));
    await vi.waitFor(() => expect(state()?.status).toBe("success"));
    const loadedAt = state()?.dataUpdatedAt ?? Number.NaN;

    // Scrolled away, then back so that the dwell ends `age` ms after the load.
    rerender(<SectionsCard courseId="ECON 101" inView={false} />);
    await act(() => vi.advanceTimersByTimeAsync(loadedAt + age - SECTIONS_DWELL_MS - Date.now()));
    rerender(<SectionsCard courseId="ECON 101" inView />);
    await act(() => vi.advanceTimersByTimeAsync(SECTIONS_DWELL_MS));

    await vi.waitFor(() => expect(backend.calls).toHaveLength(requests));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(backend.calls).toHaveLength(requests);
  });

  it("normalises the sections, and keeps a failure as an error rather than 'no sections'", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/ECON%20101/sections", () => json(econSections));
    backend.on("GET", "/api/courses/CS%20999/sections", () => json({ detail: "Rate limit exceeded." }, 429, { "Retry-After": "5" }));

    const econ = renderDataHook(() => useCourseSections("ECON 101", "1271", { enabled: true }), { backend });
    await waitFor(() => expect(econ.result.current.isSuccess).toBe(true));
    expect(econ.result.current.data?.map((section) => section.label)).toEqual(["Sec 1", "Sec 101", "Sec 102", "Sec 2", "Sec 3", "Sec 81", "Sec 82"]);

    const failing = renderDataHook(() => useCourseSections("CS 999", "1271", { enabled: true }), { backend });
    await waitFor(() => expect(failing.result.current.isError).toBe(true));
    expect(failing.result.current.data).toBeUndefined();
  });
});

describe("useCourseDetail", () => {
  it("loads the course page for the term without a token", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/CS%20479/detail", () => json(cs479Detail));
    const { result } = renderDataHook(() => useCourseDetail("CS 479", "1271"), { backend });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.course.id).toBe("CS 479");
    expect(result.current.data?.sections).toHaveLength(8);
    expect(backend.calls[0]?.url.searchParams.get("term")).toBe("1271");
    expect(backend.calls[0]?.headers.get("Authorization")).toBeNull();
  });

  it("does not retry a course that does not exist, even with the app’s retry policy", async () => {
    const backend = createFakeBackend();
    backend.on("GET", /\/detail$/, () => json({ detail: "Course 'FAKE 999' not found" }, 404));
    const { result } = renderDataHook(() => useCourseDetail("FAKE 999", "1271"), { backend, queryClient: createQueryClient() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ kind: "not_found", serverMessage: "Course 'FAKE 999' not found" });
    expect(backend.calls).toHaveLength(1);
  });
});

describe("useLiveSeats (CD-14)", () => {
  it("waits until it is enabled, then maps the live counts", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/courses/CS%20479/seats", () => json(cs479Seats));
    const { result, rerender } = renderDataHook(({ enabled }: { enabled: boolean }) => useLiveSeats("CS 479", "1271", { enabled }), { backend }, {
      enabled: false,
    });
    expect(backend.calls).toHaveLength(0);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.isLive).toBe(true);
  });

  it("fails silently and once: no toast, no retry", async () => {
    const toast = vi.spyOn(notify, "error");
    const backend = createFakeBackend();
    let attempt = 0;
    backend.on("GET", /\/seats$/, () => {
      attempt += 1;
      return attempt === 1 ? json(cs479Seats) : new Response("Internal Server Error", { status: 500 });
    });
    const { result } = renderDataHook(() => useLiveSeats("CS 479", "1271", { enabled: true }), { backend, queryClient: createQueryClient() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    await act(() => result.current.refetch());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data?.isLive).toBe(true);
    expect(backend.calls).toHaveLength(2);
    expect(toast).not.toHaveBeenCalled();
  });
});
