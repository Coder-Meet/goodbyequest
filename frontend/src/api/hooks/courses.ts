import {
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  type UseInfiniteQueryResult,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { type Course, type CourseDetail, type LiveSeats, normalizeCourse, normalizeCourseDetail, normalizeLiveSeats } from "@/domain/course";
import { normalizeSection, type Section } from "@/domain/section";
import type { ApiClient } from "../client";
import { useApiClient } from "../useApiClient";
import {
  type ApiCourseSearchQuery,
  getCourseDetail,
  getCourseSeats,
  getCourseSections,
  searchCourses,
} from "../endpoints/courses";
import type { ApiError } from "../errors";
import { createLimiter } from "../limiter";
import { queryKeys } from "../queryKeys";
import { scopedToQueryClient } from "../scoped";
import { useDwell } from "./useDwell";

export const COURSE_SORTS = ["alpha", "alpha-desc", "code", "rating", "ease", "useful", "reviews"] as const;
export type CourseSort = (typeof COURSE_SORTS)[number];

/** Which rating `minRating` applies to. */
export const RATING_METRICS = ["liked", "easy", "useful"] as const;
export type RatingMetric = (typeof RATING_METRICS)[number];

export const BREADTH_CATEGORIES = ["Humanities", "Social Science", "Pure Science", "Applied Science"] as const;
export type BreadthCategory = (typeof BREADTH_CATEGORIES)[number];

export interface CourseSearchParams {
  /** Matches course code, title and description. */
  q: string;
  breadth: BreadthCategory | null;
  /** 0 for any level, else 100, 200, 300 or 400 and up. */
  minLevel: number;
  /** 0 for any rating, else the minimum on the 5-point scale. */
  minRating: number;
  /** Used only while `minRating` is above 0 (CO-09). */
  ratingMetric: RatingMetric;
  sortBy: CourseSort;
  /** Only courses with sections in the selected term. */
  offeredOnly: boolean;
}

/**
 * What the explorer opens on (CO-01). "Most reviewed", as the approved prototype shows it (lead
 * ruling of 2026-11-27, which replaces 13e's A to Z for Q10): with real data, A to Z opened on 30
 * courses not offered in the term. The rail's and the tour's catalogue counts share it.
 */
export const DEFAULT_COURSE_SEARCH: Readonly<CourseSearchParams> = {
  q: "",
  breadth: null,
  minLevel: 0,
  minRating: 0,
  ratingMetric: "liked",
  sortBy: "reviews",
  offeredOnly: false,
};

export const COURSE_PAGE_SIZE = 30;

/** Every page loaded so far for one search, in order and without repeats. */
export interface CourseSearchResult {
  courses: Course[];
  /** Matches for the whole search, not only the pages loaded. */
  total: number;
}

interface CourseSearchPage {
  courses: Course[];
  total: number;
  offset: number;
}

/**
 * The backend parameters for a search, without the page offset. It is also the query key, so a
 * parameter that does not change the answer (the metric without a minimum rating, surrounding
 * spaces) does not start a new search.
 */
export function toCourseSearchQuery(params: CourseSearchParams, termCode: string): Omit<ApiCourseSearchQuery, "offset"> {
  const q = params.q.trim();
  const hasMinimumRating = params.minRating > 0;
  return {
    q: q === "" ? undefined : q,
    breadth: params.breadth ?? undefined,
    min_level: params.minLevel > 0 ? params.minLevel : undefined,
    min_rating: hasMinimumRating ? params.minRating : undefined,
    rating_metric: hasMinimumRating ? params.ratingMetric : undefined,
    sort_by: params.sortBy,
    offered_term: params.offeredOnly ? true : undefined,
    term: termCode,
    limit: COURSE_PAGE_SIZE,
  };
}

/** Flattens the loaded pages. A course that moved between page loads is listed once. */
function joinPages(data: InfiniteData<CourseSearchPage, number>): CourseSearchResult {
  const seen = new Set<string>();
  const courses: Course[] = [];
  for (const page of data.pages) {
    for (const course of page.courses) {
      if (seen.has(course.id)) continue;
      seen.add(course.id);
      courses.push(course);
    }
  }
  return { courses, total: data.pages.at(-1)?.total ?? 0 };
}

/**
 * Course search with infinite scroll (CO-01 to CO-18). The key holds every parameter and the
 * term, so a response or a next page for an earlier search can only land in that search's
 * cache (CO-03, CO-14); leaving a search cancels its request. While a new search loads, the
 * previous results stay as placeholder data (`isPlaceholderData`) so the list does not blank.
 */
export function useCourseSearch(
  params: CourseSearchParams,
  termCode: string,
): UseInfiniteQueryResult<CourseSearchResult, ApiError> {
  const api = useApiClient();
  const query = toCourseSearchQuery(params, termCode);
  return useInfiniteQuery({
    queryKey: queryKeys.courseSearch(query, termCode),
    queryFn: async ({ pageParam, signal }): Promise<CourseSearchPage> => {
      const page = await searchCourses(api, { ...query, offset: pageParam }, signal);
      return { courses: page.results.map(normalizeCourse), total: page.total, offset: pageParam };
    },
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const next = last.offset + last.courses.length;
      return last.courses.length === COURSE_PAGE_SIZE && next < last.total ? next : undefined;
    },
    placeholderData: keepPreviousData,
    select: joinPages,
  });
}

/**
 * How many courses the term's catalogue holds (the rail's "Courses 10,950"): the total of a one-row
 * search with the explorer's default parameters, so the count costs one small request on every app
 * start instead of the explorer's first page of 30 courses.
 */
export function useCatalogueSize(termCode: string): UseQueryResult<number, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.catalogueSize(termCode),
    queryFn: async ({ signal }) => {
      const page = await searchCourses(api, { ...toCourseSearchQuery(DEFAULT_COURSE_SEARCH, termCode), limit: 1, offset: 0 }, signal);
      return page.total;
    },
  });
}

/** How long a card must stay in view before it asks for sections (CO-25). */
export const SECTIONS_DWELL_MS = 300;
/** The backend's own freshness window for section data (CO-24). */
const SECTIONS_STALE_MS = 120_000;
/** Section requests can each call the UW API, which has one key in production (CO-25, R5). */
export const MAX_CONCURRENT_SECTION_REQUESTS = 4;

const sectionsLimiter = scopedToQueryClient(() => createLimiter(MAX_CONCURRENT_SECTION_REQUESTS));

/**
 * One course's sections for the term, for a result card. `enabled` is whether the card is in
 * view; the request starts only after it has been in view for `SECTIONS_DWELL_MS`, and at most
 * `MAX_CONCURRENT_SECTION_REQUESTS` run at once across all cards. A failure stays an error; it
 * is never stored as "no sections" (CO-26).
 */
export function useCourseSections(
  courseId: string,
  termCode: string,
  { enabled }: { enabled: boolean },
): UseQueryResult<Section[], ApiError> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const settledInView = useDwell(enabled, SECTIONS_DWELL_MS);
  return useQuery({ ...sectionsQuery(api, queryClient, courseId, termCode), enabled: settledInView });
}

/** A course's sections for the term: one cache entry, request limiter and freshness for every page that asks. */
function sectionsQuery(api: ApiClient, queryClient: QueryClient, courseId: string, termCode: string) {
  return {
    queryKey: queryKeys.courseSections(courseId, termCode),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      sectionsLimiter(queryClient).run(async () => {
        const { sections } = await getCourseSections(api, courseId, termCode, signal);
        return sections.map((section) => normalizeSection(section.id, section));
      }, signal),
    staleTime: SECTIONS_STALE_MS,
  };
}

/**
 * Dated sections of the term from data that is cheap to get (lead ruling 13i): the term's course
 * sections already in the cache, else the sections of the first course the term offers (a one-row
 * search, then that course's sections, through the shared cache and limiter). The Schedule page
 * opens a schedule with no dated sections on the first class week these give. Kept for the session:
 * a term's class dates do not move.
 */
export function useTermSampleSections(termCode: string, { enabled }: { enabled: boolean }): UseQueryResult<Section[], ApiError> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: queryKeys.termSampleSections(termCode),
    queryFn: async ({ signal }) => {
      const cached = queryClient
        .getQueriesData<Section[]>({ queryKey: queryKeys.courseSectionsAll() })
        .filter(([key]) => key[3] === termCode)
        .flatMap(([, sections]) => sections ?? [])
        .filter((section) => section.dates !== null);
      if (cached.length > 0) return cached;
      const offered = { ...toCourseSearchQuery({ ...DEFAULT_COURSE_SEARCH, offeredOnly: true }, termCode), limit: 1, offset: 0 };
      const first = (await searchCourses(api, offered, signal)).results[0];
      if (first === undefined) return [];
      return queryClient.fetchQuery(sectionsQuery(api, queryClient, first.course_id, termCode));
    },
    enabled,
    staleTime: Infinity,
  });
}

/** The backend's largest page: more courses than anyone teaches in one term. */
const TAUGHT_SEARCH_LIMIT = 100;

/**
 * The ids of the term's courses with a section whose instructor field contains `name`: the search's
 * `professor` filter, one database query that never reaches UW's API. The professor page asks for
 * the sections of these courses only, instead of every course the professor ever taught.
 */
export function useCoursesTaughtBy(name: string, termCode: string, { enabled }: { enabled: boolean }): UseQueryResult<string[], ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.coursesTaughtBy(name, termCode),
    queryFn: async ({ signal }) => {
      const page = await searchCourses(api, { professor: name, sort_by: "code", term: termCode, limit: TAUGHT_SEARCH_LIMIT, offset: 0 }, signal);
      return page.results.map((course) => course.course_id);
    },
    enabled,
  });
}

/**
 * Several courses' sections for the term at once (the professor page's "Teaching in Winter 2027"),
 * through the same cache, limiter and freshness as `useCourseSections`, so at most
 * `MAX_CONCURRENT_SECTION_REQUESTS` run at once; one result per course, in the order given.
 */
export function useSectionsOfCourses(courseIds: readonly string[], termCode: string): UseQueryResult<Section[], ApiError>[] {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useQueries({ queries: courseIds.map((courseId) => sectionsQuery(api, queryClient, courseId, termCode)) });
}

const DETAIL_STALE_MS = 5 * 60_000;

/** Everything on a course page (CD-01). A 404 is not retried (`not_found` never is). */
export function useCourseDetail(courseId: string, termCode: string): UseQueryResult<CourseDetail, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.courseDetail(courseId, termCode),
    queryFn: async ({ signal }) => normalizeCourseDetail(await getCourseDetail(api, courseId, termCode, signal)),
    staleTime: DETAIL_STALE_MS,
  });
}

const SEATS_STALE_MS = 60_000;

/**
 * Live seat counts for a course page (CD-14, CD-15). Pass `enabled` once the detail has loaded.
 * Refetched when the window regains focus and by `refetch()` (the refresh control), never on an
 * interval: production has one UW API key. Errors are silent and not retried; the page keeps the
 * stored numbers.
 */
export function useLiveSeats(
  courseId: string,
  termCode: string,
  { enabled }: { enabled: boolean },
): UseQueryResult<LiveSeats, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.courseSeats(courseId, termCode),
    queryFn: async ({ signal }) => normalizeLiveSeats(await getCourseSeats(api, courseId, termCode, signal)),
    enabled,
    staleTime: SEATS_STALE_MS,
    refetchOnWindowFocus: true,
    retry: false,
    meta: { silent: true },
  });
}
