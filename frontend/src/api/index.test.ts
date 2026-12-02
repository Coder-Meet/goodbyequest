import { describe, expect, it } from "vitest";
import * as api from "./index";

describe("the data layer’s public API", () => {
  it("exports exactly its documented public API", () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        "ApiError",
        "ApiProvider",
        "BREADTH_CATEGORIES",
        "COURSE_SORTS",
        "DEFAULT_COURSE_SEARCH",
        "RATING_METRICS",
        "TIMEOUT_BUDGET_MS",
        "isApiError",
        "mutationKeys",
        "queryKeys",
        "scheduleProposalSchema",
        "useAddSection",
        "useAddToWatchlist",
        "useApiClient",
        "useApplyChanges",
        "useCatalogueSize",
        "useChatSend",
        "useChatThread",
        "useChatThreads",
        "useCourseDetail",
        "useCoursesTaughtBy",
        "useCourseSearch",
        "useCourseSections",
        "useCreateChatThread",
        "useCreateSchedule",
        "useDeleteChatThread",
        "useDeleteSchedule",
        "useDeleteScheduleAiThread",
        "useEnsureDefaultSchedule",
        "useFailureWhileRetrying",
        "useLiveSeats",
        "useProfessor",
        "useRemoveCourse",
        "useRemoveFromWatchlist",
        "useRemoveSection",
        "useRenameSchedule",
        "useScheduleAiMessages",
        "useScheduleAiSend",
        "useScheduleAiThreads",
        "useSchedules",
        "useSectionsOfCourses",
        "useSelectTerm",
        "useSelectedTerm",
        "useSetNotify",
        "useTermSampleSections",
        "useTerms",
        "useUploadFile",
        "useUsage",
        "useWatchlist",
        "userMessage",
      ].sort(),
    );
  });

  it("states the time budgets of G-10", () => {
    expect(api.TIMEOUT_BUDGET_MS).toEqual({ default: 20_000, live: 30_000, ai: 70_000, upload: 60_000 });
  });
});
