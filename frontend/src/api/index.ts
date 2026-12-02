/**
 * The data layer's public API (map 5.5). Pages and kits import from here; the endpoint functions,
 * schemas and the client stay internal except where noted.
 */

export { ApiProvider, type ApiProviderProps } from "./ApiProvider";
export { type ApiClient, TIMEOUT_BUDGET_MS, type TimeoutClass } from "./client";
export { ApiError, type ApiErrorKind, isApiError, userMessage } from "./errors";
export { useApiClient } from "./useApiClient";
export { mutationKeys, queryKeys } from "./queryKeys";
/** For storing AI proposals: validate with this, read back with `normalizeProposal` from `@/domain`. */
export { type ApiScheduleProposal, scheduleProposalSchema } from "./schemas/schedules";

export { type Term, type TermList, useSelectedTerm, useSelectTerm, useTerms } from "./hooks/terms";
export {
  BREADTH_CATEGORIES,
  type BreadthCategory,
  COURSE_SORTS,
  type CourseSearchParams,
  type CourseSearchResult,
  type CourseSort,
  DEFAULT_COURSE_SEARCH,
  RATING_METRICS,
  type RatingMetric,
  useCatalogueSize,
  useCoursesTaughtBy,
  useCourseDetail,
  useCourseSearch,
  useCourseSections,
  useLiveSeats,
  useSectionsOfCourses,
  useTermSampleSections,
} from "./hooks/courses";
export { useProfessor } from "./hooks/professors";
export { type FailureWhileRetrying, useFailureWhileRetrying } from "./hooks/useFailureWhileRetrying";
export {
  type AddSectionVariables,
  type ApplyChangesOutcome,
  type ApplyChangesVariables,
  type CreateScheduleVariables,
  type RemoveCourseVariables,
  type RemoveSectionVariables,
  type RenameScheduleVariables,
  useAddSection,
  useApplyChanges,
  useCreateSchedule,
  useDeleteSchedule,
  useEnsureDefaultSchedule,
  useRemoveCourse,
  useRemoveSection,
  useRenameSchedule,
  useSchedules,
} from "./hooks/schedules";
export {
  type DeleteScheduleAiThreadVariables,
  type ScheduleAiSendVariables,
  useDeleteScheduleAiThread,
  useScheduleAiMessages,
  useScheduleAiSend,
  useScheduleAiThreads,
} from "./hooks/scheduleAi";
export {
  type AddToWatchlistVariables,
  type RemoveFromWatchlistVariables,
  type SetNotifyVariables,
  useAddToWatchlist,
  useRemoveFromWatchlist,
  useSetNotify,
  useWatchlist,
} from "./hooks/watchlist";
export {
  type ChatSendVariables,
  useChatSend,
  useChatThread,
  useChatThreads,
  useCreateChatThread,
  useDeleteChatThread,
} from "./hooks/chat";
export { useUploadFile } from "./hooks/upload";
export { useUsage } from "./hooks/usage";
