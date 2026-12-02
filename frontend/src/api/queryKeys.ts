/**
 * Every query and mutation key, in one place (map 5.5). Keys for term-dependent data end in the
 * term code, so data for one term can never be shown under another.
 */
export const queryKeys = {
  terms: () => ["terms"] as const,
  courseSearchAll: () => ["courses", "search"] as const,
  courseSearch: (params: object, termCode: string) => ["courses", "search", params, termCode] as const,
  catalogueSize: (termCode: string) => ["courses", "catalogue-size", termCode] as const,
  courseSectionsAll: () => ["courses", "sections"] as const,
  courseSections: (courseId: string, termCode: string) => ["courses", "sections", courseId, termCode] as const,
  termSampleSections: (termCode: string) => ["courses", "term-sample-sections", termCode] as const,
  coursesTaughtBy: (name: string, termCode: string) => ["courses", "taught-by", name, termCode] as const,
  courseDetail: (courseId: string, termCode: string) => ["courses", "detail", courseId, termCode] as const,
  courseSeats: (courseId: string, termCode: string) => ["courses", "seats", courseId, termCode] as const,
  /** A null id belongs to a query that is switched off; it is never fetched. */
  professor: (professorId: number | null) => ["professors", professorId] as const,
  schedules: () => ["schedules"] as const,
  scheduleLists: () => ["schedules", "list"] as const,
  scheduleList: (termCode: string) => ["schedules", "list", termCode] as const,
  /** Everything about one schedule's AI conversations: the thread list and each thread. */
  scheduleAi: (scheduleId: number | null) => ["schedules", scheduleId, "ai-threads"] as const,
  scheduleAiThread: (scheduleId: number | null, threadId: number | null) => ["schedules", scheduleId, "ai-threads", threadId] as const,
  watchlistAll: () => ["watchlist"] as const,
  watchlist: (termCode: string) => ["watchlist", termCode] as const,
  chatThreads: () => ["chat", "threads", "chat"] as const,
  chatThread: (threadId: number | null) => ["chat", "thread", threadId] as const,
  usage: () => ["chat", "usage"] as const,
};

/**
 * Prefixes of everything that depends on the selected term (map 5.5). Changing the term
 * invalidates them all.
 */
export const termKeyedQueryPrefixes = [
  queryKeys.schedules(),
  queryKeys.watchlistAll(),
  ["courses", "sections"],
  ["courses", "seats"],
  ["courses", "detail"],
  queryKeys.courseSearchAll(),
] as const;

/** Keys of mutations whose pending state a page reads with `useMutationState`. */
export const mutationKeys = {
  chatSend: () => ["chat", "send"] as const,
  scheduleAiSend: () => ["schedules", "ai-send"] as const,
  /** Every edit of the schedule lists: they are refetched only when the last edit settles. */
  scheduleEdit: () => ["schedules", "edit"] as const,
  /** Removing items and toggling alerts, for the same reason. */
  watchlistEdit: () => ["watchlist", "edit"] as const,
};
