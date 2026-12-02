import {
  type QueryClient,
  type QueryKey,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useSession } from "@/auth/AuthContext";
import { judgeBySchedule, matchApplyResults, type ProposalResult, type ScheduleProposal, toChangeRequest } from "@/domain/proposal";
import { normalizeSchedule, type Schedule, type ScheduleEntry, toAddSectionRequest } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { useApiClient } from "../useApiClient";
import type { ApiClient } from "../client";
import {
  addScheduleSection,
  applyScheduleChanges,
  createSchedule,
  deleteSchedule,
  getSchedule,
  listSchedules,
  removeScheduleSection,
  renameSchedule,
} from "../endpoints/schedules";
import { ApiError } from "../errors";
import { evenIfUnreadable, readAgain } from "../unreadable";
import { withTabLock } from "../locks";
import { mutationKeys, queryKeys } from "../queryKeys";
import { scopedToQueryClient } from "../scoped";
import { ignoreNotFound } from "./util";

/**
 * The selected term's schedules, newest first: one shared list for the Schedule page, the
 * add-to-schedule flow, the proposal card and chat (PC-03). Always sends the term, and the key
 * ends in it, so a slow answer for the previous term can never replace this one (SC-15).
 */
export function useSchedules(termCode: string): UseQueryResult<Schedule[], ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.scheduleList(termCode),
    queryFn: async ({ signal }) => (await listSchedules(api, termCode, signal)).map(normalizeSchedule),
  });
}

/*
 * Every edit of the schedule lists follows one rule (SC-12, SC-13, SC-35 to SC-37, PC-15, D2):
 *  1. Before it touches the cache (optimistically in onMutate, or with the server's answer in
 *     onSuccess), it cancels any list request in flight. That request started before the edit, so
 *     its answer would overwrite the edit, and nothing would correct it afterwards.
 *  2. The edits share one mutation key, and the lists are refetched once the last of them settles
 *     (`settleScheduleEdit`). A refetch while another edit is still running could bring back a
 *     section that edit has already taken out.
 */

/** Rule 1: cancels list requests in flight, so none of their older answers lands after an edit. */
function cancelListRequests(queryClient: QueryClient): Promise<void> {
  return queryClient.cancelQueries({ queryKey: queryKeys.scheduleLists() });
}

/** Rule 2: refetches the lists after an edit settles, unless another edit is still running. */
function settleScheduleEdit(queryClient: QueryClient): void {
  if (queryClient.isMutating({ mutationKey: mutationKeys.scheduleEdit() }) === 1) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.scheduleLists() });
  }
}

/** Applies `update` to every cached schedule list (a schedule lives in its own term's list). */
function updateScheduleLists(queryClient: QueryClient, update: (list: Schedule[]) => Schedule[]): void {
  queryClient.setQueriesData<Schedule[]>({ queryKey: queryKeys.scheduleLists() }, (list) =>
    list === undefined ? list : update(list),
  );
}

/**
 * Puts a schedule the server returned in place of the cached copy, wherever it is cached. A list
 * that does not hold it yet picks it up from the refetch when the edit settles.
 */
function replaceSchedule(queryClient: QueryClient, schedule: Schedule): void {
  updateScheduleLists(queryClient, (list) => list.map((cached) => (cached.id === schedule.id ? schedule : cached)));
}

/** The cached copy of a schedule, from whichever term's list holds it; null when none does. */
function cachedSchedule(queryClient: QueryClient, scheduleId: number): Schedule | null {
  for (const [, list] of queryClient.getQueriesData<Schedule[]>({ queryKey: queryKeys.scheduleLists() })) {
    const found = list?.find((schedule) => schedule.id === scheduleId);
    if (found !== undefined) return found;
  }
  return null;
}

const classNumbersOf = (schedule: Schedule): Set<number> => new Set(schedule.entries.map((entry) => entry.section.classNumber));

export interface CreateScheduleVariables {
  termCode: string;
  name: string;
}

/**
 * Creates a schedule. When the server made it but its answer cannot be read, the term's list is
 * read again and the newest schedule of that name is the one it made. Null when the list cannot be
 * read either (a backend change to the schedule's shape reaches both), or does not show it yet:
 * the schedule was made all the same, so this never reports a failure that invites a second one.
 */
function createAndRead(api: ApiClient, termCode: string, name: string): Promise<Schedule | null> {
  return evenIfUnreadable<Schedule | null>(createSchedule(api, { name, term: termCode }).then(normalizeSchedule), async () => {
    const list = await readAgain(() => listSchedules(api, termCode));
    const made = list
      ?.map(normalizeSchedule)
      .filter((schedule) => schedule.name.trim() === name.trim())
      .sort((a, b) => b.id - a.id)[0];
    return made ?? null;
  });
}

/**
 * Creates a schedule in a term and puts it first in that term's list, as the server orders it.
 * Resolves with null when the server made it but neither its answer nor the list could be read:
 * done, so the caller closes its dialog, and the lists are refetched as after any edit.
 */
export function useCreateSchedule(): UseMutationResult<Schedule | null, ApiError, CreateScheduleVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<Schedule | null, ApiError, CreateScheduleVariables>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: ({ termCode, name }) => createAndRead(api, termCode, name),
    onSuccess: async (schedule, { termCode }) => {
      if (schedule === null) return;
      await cancelListRequests(queryClient);
      queryClient.setQueryData<Schedule[]>(queryKeys.scheduleList(termCode), (list) =>
        list === undefined ? list : [schedule, ...list.filter((cached) => cached.id !== schedule.id)],
      );
    },
    onSettled: () => settleScheduleEdit(queryClient),
  });
}

export interface RenameScheduleVariables {
  scheduleId: number;
  name: string;
}

/**
 * Renames a schedule. Renamed even when its answer cannot be read: the schedule is read again
 * instead, and when that read fails too the rename resolves with null (done; the lists are
 * refetched as after any edit).
 */
export function useRenameSchedule(): UseMutationResult<Schedule | null, ApiError, RenameScheduleVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<Schedule | null, ApiError, RenameScheduleVariables>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: ({ scheduleId, name }) =>
      evenIfUnreadable<Schedule | null>(renameSchedule(api, scheduleId, name).then(normalizeSchedule), async () => {
        const schedule = await readAgain(() => getSchedule(api, scheduleId));
        return schedule === null ? null : normalizeSchedule(schedule);
      }),
    onSuccess: async (schedule) => {
      if (schedule === null) return;
      await cancelListRequests(queryClient);
      replaceSchedule(queryClient, schedule);
    },
    onSettled: () => settleScheduleEdit(queryClient),
  });
}

/** Deletes a schedule (ask first: it removes every section in it). Its AI threads are forgotten too. */
export function useDeleteSchedule(): UseMutationResult<void, ApiError, number> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, number>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: (scheduleId) => ignoreNotFound(deleteSchedule(api, scheduleId)),
    onSuccess: async (_result, scheduleId) => {
      await cancelListRequests(queryClient);
      updateScheduleLists(queryClient, (list) => list.filter((schedule) => schedule.id !== scheduleId));
      queryClient.removeQueries({ queryKey: queryKeys.scheduleAi(scheduleId) });
    },
    onSettled: () => settleScheduleEdit(queryClient),
  });
}

export interface AddSectionVariables {
  scheduleId: number;
  section: Section;
}

/**
 * Adds a section to a schedule and returns the server's warnings (AS-07). The response has no
 * schedule in it, so the section appears with the refetch when the edit settles. Silent: the
 * caller words a duplicate (409, `conflict`) and a section from another term (`validation` with
 * code `term_mismatch`).
 */
export function useAddSection(): UseMutationResult<{ warnings: string[] }, ApiError, AddSectionVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<{ warnings: string[] }, ApiError, AddSectionVariables>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: async ({ scheduleId, section }) => {
      const { warnings } = await addScheduleSection(api, scheduleId, toAddSectionRequest(section));
      return { warnings };
    },
    onSettled: () => settleScheduleEdit(queryClient),
    meta: { silent: true },
  });
}

/** An entry taken out of a cached list optimistically, and where it was. */
interface TakenEntry {
  queryKey: QueryKey;
  scheduleId: number;
  entry: ScheduleEntry;
  index: number;
}

function takeEntries(queryClient: QueryClient, scheduleId: number, matches: (entry: ScheduleEntry) => boolean): TakenEntry[] {
  const taken: TakenEntry[] = [];
  for (const [queryKey, list] of queryClient.getQueriesData<Schedule[]>({ queryKey: queryKeys.scheduleLists() })) {
    if (list === undefined) continue;
    const next = list.map((schedule) => {
      if (schedule.id !== scheduleId) return schedule;
      schedule.entries.forEach((entry, index) => {
        if (matches(entry)) taken.push({ queryKey, scheduleId, entry, index });
      });
      return { ...schedule, entries: schedule.entries.filter((entry) => !matches(entry)) };
    });
    queryClient.setQueryData(queryKey, next);
  }
  return taken;
}

/** Puts entries back after a failed removal, unless a refetch has already brought them back. */
function restoreEntries(queryClient: QueryClient, taken: readonly TakenEntry[]): void {
  for (const { queryKey, scheduleId, entry, index } of taken) {
    queryClient.setQueryData<Schedule[]>(queryKey, (list) =>
      list?.map((schedule) => {
        const present = schedule.entries.some((cached) => cached.section.classNumber === entry.section.classNumber);
        if (schedule.id !== scheduleId || present) return schedule;
        const entries = [...schedule.entries];
        entries.splice(index, 0, entry);
        return { ...schedule, entries };
      }),
    );
  }
}

export interface RemoveSectionVariables {
  scheduleId: number;
  classNumber: number;
}

/**
 * Removes one section. Optimistic: it leaves the cached schedule at once and comes back if the
 * server refuses (SC-36), with the cache's error toast. A section that is already gone counts
 * as removed.
 */
export function useRemoveSection(): UseMutationResult<void, ApiError, RemoveSectionVariables, TakenEntry[]> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, RemoveSectionVariables, TakenEntry[]>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: ({ scheduleId, classNumber }) => ignoreNotFound(removeScheduleSection(api, scheduleId, classNumber)),
    onMutate: async ({ scheduleId, classNumber }) => {
      await cancelListRequests(queryClient);
      return takeEntries(queryClient, scheduleId, (entry) => entry.section.classNumber === classNumber);
    },
    onError: (_error, _variables, taken) => {
      if (taken !== undefined) restoreEntries(queryClient, taken);
    },
    onSettled: () => settleScheduleEdit(queryClient),
  });
}

export interface RemoveCourseVariables {
  /** The schedule as shown, so the sections removed are the ones the student saw. */
  schedule: Schedule;
  courseId: string;
}

/**
 * Removes every section of one course (SC-37): one request per section, in sequence, and one
 * refetch at the end. Optimistic; if a delete fails part way, the list is refetched rather than
 * rolled back, so it matches what the server kept.
 */
export function useRemoveCourse(): UseMutationResult<void, ApiError, RemoveCourseVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, RemoveCourseVariables>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: async ({ schedule, courseId }) => {
      const classNumbers = schedule.entries
        .filter((entry) => entry.section.courseId === courseId)
        .map((entry) => entry.section.classNumber);
      for (const classNumber of classNumbers) {
        await ignoreNotFound(removeScheduleSection(api, schedule.id, classNumber));
      }
    },
    onMutate: async ({ schedule, courseId }) => {
      await cancelListRequests(queryClient);
      takeEntries(queryClient, schedule.id, (entry) => entry.section.courseId === courseId);
    },
    onSettled: () => settleScheduleEdit(queryClient),
  });
}

export interface ApplyChangesVariables {
  scheduleId: number;
  proposals: readonly ScheduleProposal[];
}

export type ApplyChangesOutcome =
  | {
      kind: "answered";
      /** One per proposal, in order: applied, failed (and why) or not applicable. */
      results: ProposalResult[];
      /** The schedule after the changes; null when nothing could be sent. */
      schedule: Schedule | null;
      /**
       * Whether each verdict is sure enough to undo: always for the server's own, and for verdicts
       * read from the schedule only when it changed exactly as they say (`judgeBySchedule`).
       */
      certain: boolean;
    }
  /**
   * The server took the changes, but neither its answer nor the schedule could be read: what
   * changed is unknown here, and is never reported as nothing.
   */
  | { kind: "unconfirmed" };

/**
 * Applies AI proposals to a schedule (PC-12 to PC-15). Only proposals that can change something
 * are sent. The server answers 200 even when changes failed, so the outcome is per proposal. The
 * schedule in the answer replaces the cached one. Silent: the proposal card shows the failure.
 */
export function useApplyChanges(): UseMutationResult<ApplyChangesOutcome, ApiError, ApplyChangesVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<ApplyChangesOutcome, ApiError, ApplyChangesVariables>({
    mutationKey: mutationKeys.scheduleEdit(),
    mutationFn: async ({ scheduleId, proposals }) => {
      const changes = proposals.flatMap((proposal) => {
        const change = toChangeRequest(proposal);
        return change === null ? [] : [change];
      });
      if (changes.length === 0) return { kind: "answered", results: matchApplyResults(proposals, []), schedule: null, certain: true };
      // The schedule as this tab knew it before sending: what the changes are judged against when
      // their answer cannot be read.
      const before = cachedSchedule(queryClient, scheduleId);
      return evenIfUnreadable<ApplyChangesOutcome>(
        applyScheduleChanges(api, scheduleId, changes).then((response) => ({
          kind: "answered",
          results: matchApplyResults(proposals, response.applied),
          schedule: normalizeSchedule(response.schedule),
          certain: true,
        })),
        // Applied, but the answer saying how cannot be read: the schedule as it is now, against the
        // schedule before, tells, when it can be read; the same backend change usually reaches it too.
        async () => {
          const read = await readAgain(() => getSchedule(api, scheduleId));
          if (read === null) return { kind: "unconfirmed" };
          const schedule = normalizeSchedule(read);
          const { results, certain } = judgeBySchedule(proposals, before === null ? null : classNumbersOf(before), classNumbersOf(schedule));
          return { kind: "answered", results, schedule, certain };
        },
      );
    },
    onSuccess: async (outcome) => {
      if (outcome.kind !== "answered" || outcome.schedule === null) return;
      await cancelListRequests(queryClient);
      replaceSchedule(queryClient, outcome.schedule);
    },
    onSettled: () => settleScheduleEdit(queryClient),
    meta: { silent: true },
  });
}

/** Default-schedule creations in progress, by user and term (the in-tab half of the guard). */
const defaultScheduleRuns = scopedToQueryClient(() => new Map<string, Promise<Schedule>>());

interface EnsureDefaultScheduleInput {
  api: ApiClient;
  queryClient: QueryClient;
  userId: string;
  termCode: string;
  name: string;
}

/**
 * Gives the term a schedule if it has none, at most once (SC-03): calls in this tab for the same
 * user and term share one run, and across tabs the run holds a Web Lock and reads the list again
 * inside it, so a schedule another tab just created is found instead of duplicated.
 */
function ensureDefaultSchedule({ api, queryClient, userId, termCode, name }: EnsureDefaultScheduleInput): Promise<Schedule> {
  const runs = defaultScheduleRuns(queryClient);
  const key = `${userId}:${termCode}`;
  const running = runs.get(key);
  if (running !== undefined) return running;

  const run = withTabLock(`goodbyequest:default-schedule:${key}`, async () => {
    const existing = (await listSchedules(api, termCode)).map(normalizeSchedule);
    const [newest] = existing;
    if (newest !== undefined) return { list: existing, schedule: newest };
    const created = await createAndRead(api, termCode, name);
    // Made, but neither its answer nor the list can be read, so there is no id to hand back. A retry
    // reads the list first, inside the lock, so it never makes a second.
    if (created === null) throw new ApiError({ kind: "contract", status: 200 });
    return { list: [created], schedule: created };
  })
    .then(async ({ list, schedule }) => {
      // The list was just read inside the lock; an older request still in flight must not replace it.
      await cancelListRequests(queryClient);
      queryClient.setQueryData(queryKeys.scheduleList(termCode), list);
      return schedule;
    })
    .finally(() => runs.delete(key));
  runs.set(key, run);
  return run;
}

/**
 * Makes sure the term has a schedule and returns one: the newest existing schedule, or a new one
 * called `name`. The Schedule page runs it when the list has loaded empty (SC-02), and the
 * add-to-schedule flow before adding to a student's first schedule (AS-01); both share the guard,
 * so together they create one schedule (SC-03, AS-11).
 */
export function useEnsureDefaultSchedule(termCode: string): UseMutationResult<Schedule, ApiError, { name: string }> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useSession();
  // Without a user the requests are refused anyway; the key only has to be stable.
  const userId = user?.id ?? "signed-out";
  return useMutation<Schedule, ApiError, { name: string }>({
    mutationFn: ({ name }) => ensureDefaultSchedule({ api, queryClient, userId, termCode, name }),
  });
}
