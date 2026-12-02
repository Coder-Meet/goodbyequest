import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import withProposals from "@/demo/fixtures/authed/chat-message-response-with-schedule-proposals.json";
import scheduleCreated from "@/demo/fixtures/authed/schedule-create-response.json";
import schedulesFixture from "@/demo/fixtures/authed/schedules.json";
import { notify } from "@/lib/notify";
import { chatResponseSchema } from "../schemas/chat";
import { type ApiSchedule, scheduleResponseSchema, schedulesResponseSchema } from "../schemas/schedules";
import { normalizeProposal } from "@/domain/proposal";
import { normalizeSchedule, type Schedule } from "@/domain/schedule";
import { normalizeSection } from "@/domain/section";
import { queryKeys } from "../queryKeys";
import {
  abortable,
  createFakeBackend,
  createTestQueryClient,
  deferred,
  type FakeBackend,
  json,
  type RecordedCall,
  renderDataHook,
  TEST_USER,
  testSession,
} from "../testing";
import {
  useAddSection,
  useApplyChanges,
  useCreateSchedule,
  useDeleteSchedule,
  useEnsureDefaultSchedule,
  useRemoveCourse,
  useRemoveSection,
  useRenameSchedule,
  useSchedules,
} from "./schedules";

const [backupRaw, planARaw] = schedulesResponseSchema.parse(schedulesFixture);
if (backupRaw === undefined || planARaw === undefined) throw new Error("The schedules fixture changed");
const PLAN_A = normalizeSchedule(planARaw);
const CREATED = scheduleResponseSchema.parse(scheduleCreated);

/** A query client that already holds the term's list, as it does once the Schedule page has loaded it. */
function withList(list: readonly ApiSchedule[], termCode = "1271") {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(queryKeys.scheduleList(termCode), list.map(normalizeSchedule));
  return queryClient;
}

const cachedList = (queryClient: ReturnType<typeof createTestQueryClient>, termCode = "1271") =>
  queryClient.getQueryData<Schedule[]>(queryKeys.scheduleList(termCode));

const sectionNumbers = (schedule: Schedule | undefined) => schedule?.entries.map((entry) => entry.section.classNumber);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSchedules", () => {
  it("always sends the term, and normalises the list", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/schedules", () => json(schedulesFixture));
    const { result } = renderDataHook(() => useSchedules("1271"), { backend });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(backend.calls[0]?.url.searchParams.get("term")).toBe("1271");
    expect(result.current.data?.map((schedule) => schedule.name)).toEqual(["Backup (mostly online)", "Plan A"]);
  });

  it("makes one request however many components read the list, also when it is empty (PC-03, BUG-02)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/schedules", () => json([]));
    const queryClient = createTestQueryClient();
    const readers = [1, 2, 3].map(() => renderDataHook(() => useSchedules("1271"), { backend, queryClient }));
    await waitFor(() => expect(readers.every(({ result }) => result.current.data?.length === 0)).toBe(true));
    readers.forEach(({ rerender }) => rerender());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]?.url.searchParams.get("term")).toBe("1271");
  });

  it("never lets a slow answer for the previous term replace the new term’s list (SC-15, BUG-44)", async () => {
    const backend = createFakeBackend();
    const answers = new Map<string, ReturnType<typeof deferred<Response>>>();
    backend.on("GET", "/api/schedules", (call) => {
      const answer = deferred<Response>();
      answers.set(call.url.searchParams.get("term") ?? "", answer);
      return abortable(call, answer.promise);
    });
    const { result, rerender } = renderDataHook(({ term }: { term: string }) => useSchedules(term), { backend }, { term: "1271" });
    await waitFor(() => expect(backend.calls).toHaveLength(1));

    rerender({ term: "1275" });
    await waitFor(() => expect(backend.calls).toHaveLength(2));
    answers.get("1275")?.resolve(json([{ ...scheduleCreated, id: 99, name: "Spring plan", term: "1275" }]));
    answers.get("1271")?.resolve(json(schedulesFixture));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((schedule) => schedule.name)).toEqual(["Spring plan"]);
    expect(backend.calls[0]?.signal?.aborted).toBe(true);
  });
});

describe("schedule edits", () => {
  it("creates a schedule in a term and puts it first in that term’s list (SC-13)", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules", () => json({ ...scheduleCreated, id: 500, name: "Plan C" }));
    const queryClient = withList([planARaw]);
    const { result } = renderDataHook(() => useCreateSchedule(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ termCode: "1271", name: "Plan C" }));

    expect(backend.calls[0]?.body).toEqual({ name: "Plan C", term: "1271" });
    expect(cachedList(queryClient)?.map((schedule) => schedule.id)).toEqual([500, 412]);
  });

  it("renames in place (SC-09)", async () => {
    const backend = createFakeBackend();
    backend.on("PATCH", "/api/schedules/412", () => json({ ...planARaw, name: "Plan A+" }));
    const queryClient = withList([backupRaw, planARaw]);
    const { result } = renderDataHook(() => useRenameSchedule(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ scheduleId: 412, name: "Plan A+" }));

    expect(backend.calls[0]?.body).toEqual({ name: "Plan A+" });
    expect(cachedList(queryClient)?.map((schedule) => schedule.name)).toEqual(["Backup (mostly online)", "Plan A+"]);
  });

  it("deletes, and treats a schedule that is already gone as deleted (SC-12)", async () => {
    const backend = createFakeBackend();
    backend.on("DELETE", "/api/schedules/412", () => json({ detail: "Schedule not found" }, 404));
    const queryClient = withList([backupRaw, planARaw]);
    queryClient.setQueryData(queryKeys.scheduleAi(412), []);
    const { result } = renderDataHook(() => useDeleteSchedule(), { backend, queryClient });

    await act(() => result.current.mutateAsync(412));

    expect(cachedList(queryClient)?.map((schedule) => schedule.id)).toEqual([418]);
    expect(queryClient.getQueryData(queryKeys.scheduleAi(412))).toBeUndefined();
  });

  it("adds a section with its data, returns the warnings and refetches the list (AS-07, AS-10)", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/courses", () => json({ added: true, warnings: ["CS 341: Missing required TST section."] }));
    backend.on("GET", "/api/schedules", () => json(schedulesFixture));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useAddSection(), { backend, queryClient });
    const section = normalizeSection(5891, {
      course_id: "CS 341",
      section_code: "3",
      professor: "TBA",
      day_pattern: "TTh",
      start_time: "13:00",
      end_time: "14:20",
      location: "UW U",
      seats_current: 57,
      seats_capacity: 90,
    });

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, section }));

    expect(outcome).toEqual({ warnings: ["CS 341: Missing required TST section."] });
    expect(backend.callsTo("POST", "/api/schedules/412/courses")[0]?.body).toEqual({
      section_id: 5891,
      course_id: "CS 341",
      section_code: "3",
      professor: null,
      day_pattern: "TTh",
      start_time: "13:00",
      end_time: "14:20",
      location: null,
      seats_current: 57,
      seats_capacity: 90,
    });
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(1));
  });

  it.each([
    ["a duplicate", 409, { detail: "Already in schedule" }, { kind: "conflict" }],
    ["a section from another term", 400, { detail: { error: "term_mismatch", message: "Wrong term." } }, { kind: "validation", code: "term_mismatch" }],
  ])("leaves %s to the caller, without a toast of its own (AS-08, AS-09)", async (_name, status, body, expected) => {
    const toast = vi.spyOn(notify, "error");
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/courses", () => json(body, status));
    const { result } = renderDataHook(() => useAddSection(), { backend });
    const section = PLAN_A.entries[0]?.section;
    if (section === undefined) throw new Error("Plan A is empty");

    await act(async () => {
      await expect(result.current.mutateAsync({ scheduleId: 412, section })).rejects.toMatchObject(expected);
    });
    expect(toast).not.toHaveBeenCalled();
  });
});

/**
 * A write the server did, answered with a body that does not match its schema (release rehearsal,
 * 2026-11-27: `total_credits: null` made a saved section read as failed). The write counts as done.
 */
describe("a write whose answer cannot be read", () => {
  const unreadable = { surprise: true };
  const section = () => {
    const first = PLAN_A.entries[0]?.section;
    if (first === undefined) throw new Error("Plan A is empty");
    return first;
  };

  it("adds the section all the same, with no warnings to show, and refetches the list", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/courses", () => json(unreadable));
    backend.on("GET", "/api/schedules", () => json(schedulesFixture));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useAddSection(), { backend, queryClient });

    let added: { warnings: string[] } | undefined;
    await act(async () => {
      added = await result.current.mutateAsync({ scheduleId: 412, section: section() });
    });
    expect(added).toEqual({ warnings: [] });
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(1));
    // The mismatch is logged (paths only), never shown.
    expect(errors.mock.calls.flat().join(" ")).toMatch(/does not match its schema/);
    errors.mockRestore();
  });

  it("counts nothing as done for a 2xx that is not JSON, which need not come from the API at all", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/courses", () => new Response("<!doctype html><div id=root></div>", { status: 200 }));
    const { result } = renderDataHook(() => useAddSection(), { backend });
    await act(async () => {
      await expect(result.current.mutateAsync({ scheduleId: 412, section: section() })).rejects.toMatchObject({ kind: "contract", status: 200 });
    });
  });

  it("still refuses a 4xx: only a 2xx answer means the write happened", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/courses", () => json({ detail: "Already in schedule" }, 409));
    const { result } = renderDataHook(() => useAddSection(), { backend });
    await act(async () => {
      await expect(result.current.mutateAsync({ scheduleId: 412, section: section() })).rejects.toMatchObject({ kind: "conflict" });
    });
  });

  it("renames, reading the schedule again for its name", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("PATCH", "/api/schedules/412", () => json(unreadable));
    backend.on("GET", "/api/schedules/412", () => json({ ...planARaw, name: "Plan A+" }));
    const queryClient = withList([backupRaw, planARaw]);
    const { result } = renderDataHook(() => useRenameSchedule(), { backend, queryClient });

    const renamed = await act(() => result.current.mutateAsync({ scheduleId: 412, name: "Plan A+" }));

    expect(renamed?.name).toBe("Plan A+");
    expect(cachedList(queryClient)?.map((schedule) => schedule.name)).toEqual(["Backup (mostly online)", "Plan A+"]);
  });

  it("creates, finding the new schedule as the newest of its name in the term", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules", () => json(unreadable));
    backend.on("GET", "/api/schedules", () => json([{ ...CREATED, id: 501, name: "Plan C" }, { ...CREATED, id: 500, name: "Plan C" }, planARaw]));
    const { result } = renderDataHook(() => useCreateSchedule(), { backend });

    const created = await act(() => result.current.mutateAsync({ termCode: "1271", name: "Plan C" }));

    expect(created).toMatchObject({ id: 501, name: "Plan C" });
    expect(backend.callsTo("GET", "/api/schedules")[0]?.url.searchParams.get("term")).toBe("1271");
  });

  it("counts a create it cannot find again as done all the same (null), never as a failure that invites a second", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules", () => json(unreadable));
    backend.on("GET", "/api/schedules", () => json([planARaw]));
    const { result } = renderDataHook(() => useCreateSchedule(), { backend });
    let created: Schedule | null | undefined;
    await act(async () => {
      created = await result.current.mutateAsync({ termCode: "1271", name: "Plan C" });
    });
    expect(created).toBeNull();
    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(1);
  });

  /** Plan A as the server holds it after the apply: what it had, plus `added`. */
  const planAWith = (...added: number[]): ApiSchedule => {
    const [course] = planARaw.courses;
    if (course === undefined) throw new Error("Plan A is empty");
    return { ...planARaw, courses: [...planARaw.courses, ...added.map((sectionId, index) => ({ ...course, schedule_course_id: 9990 + index, section_id: sectionId }))] };
  };
  const fixtureProposals = () => {
    const [first, second] = chatResponseSchema.parse(withProposals).schedule_proposals.map(normalizeProposal);
    if (first === undefined || second === undefined) throw new Error("The fixture has two proposals");
    return [first, second] as const;
  };

  it("applies, judging each proposal by the schedule before and after it, never as unchanged", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [first, second] = fixtureProposals();
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/apply-changes", () => json(unreadable));
    backend.on("GET", "/api/schedules/412", () => json(planAWith(5891)));
    const queryClient = withList([planARaw]);
    const { result } = renderDataHook(() => useApplyChanges(), { backend, queryClient });

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [first, second] }));

    expect(outcome.kind === "answered" && outcome.results.map((entry) => entry.outcome)).toEqual(["applied", "failed"]);
    // Plan A changed by exactly the change read as applied: sure enough to undo.
    expect(outcome.kind === "answered" && outcome.certain).toBe(true);
    expect(sectionNumbers(cachedList(queryClient)?.[0])).toContain(5891);
  });

  it("never reads an add of a section the schedule already had as applied (frontend review 2)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [first] = fixtureProposals();
    const backend = createFakeBackend();
    // The server refused the add (already_in_schedule) in an answer this client cannot read.
    backend.on("POST", "/api/schedules/412/apply-changes", () => json(unreadable));
    backend.on("GET", "/api/schedules/412", () => json(planAWith(5891)));
    const queryClient = withList([planAWith(5891)]);
    const { result } = renderDataHook(() => useApplyChanges(), { backend, queryClient });

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [first] }));

    expect(outcome).toMatchObject({ kind: "answered", results: [{ outcome: "failed", failure: "alreadyInSchedule" }], certain: true });
  });

  it("is not certain of a change read from a schedule it had no copy of before", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [first] = fixtureProposals();
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/apply-changes", () => json(unreadable));
    backend.on("GET", "/api/schedules/412", () => json(planAWith(5891)));
    const { result } = renderDataHook(() => useApplyChanges(), { backend });

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [first] }));

    expect(outcome).toMatchObject({ kind: "answered", results: [{ outcome: "applied" }], certain: false });
  });
});

/**
 * The same backend change reaching the write's answer and the read that recovers it: State 3's
 * `total_credits` was in the apply answer, the schedule, the list and the create answer alike. Here
 * it drifts to a string the schema refuses, in the write and in the read. The write still counts
 * as done.
 */
describe("a write whose answer and re-read both fail the same schema", () => {
  const drifted = (schedule: ApiSchedule) => ({ ...schedule, total_credits: "unknown" });
  const proposals = chatResponseSchema.parse(withProposals).schedule_proposals.map(normalizeProposal);

  it("applies, and reports the changes as sent but unconfirmed, never as unchanged", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [first, second] = proposals;
    if (first === undefined || second === undefined) throw new Error("The fixture has two proposals");
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/apply-changes", () =>
      json({
        applied: [
          { action: "add", course_id: "CS 341", success: true, error: null, code: null },
          { action: "add", course_id: "CS 341", success: true, error: null, code: null },
        ],
        schedule: drifted(planARaw),
      }),
    );
    backend.on("GET", "/api/schedules/412", () => json(drifted(planARaw)));
    backend.on("GET", "/api/schedules", () => json([drifted(planARaw)]));
    const queryClient = withList([planARaw]);
    const { result } = renderDataHook(() => useApplyChanges(), { backend, queryClient });

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [first, second] }));

    expect(outcome).toEqual({ kind: "unconfirmed" });
    expect(backend.callsTo("GET", "/api/schedules/412")).toHaveLength(1);
    // Logged for each unreadable answer (paths only), never shown.
    expect(errors.mock.calls.flat().join(" ")).toMatch(/apply-changes answered with a body that does not match its schema/);
    expect(errors.mock.calls.flat().join(" ")).toMatch(/GET \/api\/schedules\/412 answered with a body that does not match its schema/);
  });

  it("creates: done (null) with no second request, and the term's list is refetched", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules", () => json(drifted(CREATED)));
    backend.on("GET", "/api/schedules", () => json([drifted(CREATED), drifted(planARaw)]));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useCreateSchedule(), { backend, queryClient });

    let created: Schedule | null | undefined;
    await act(async () => {
      created = await result.current.mutateAsync({ termCode: "1271", name: "Plan C" });
    });

    expect(created).toBeNull();
    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(1);
    // Once to find it, once as the refetch after the edit.
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(2));
  });

  it("renames: done (null), the cached name left for the refetch", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("PATCH", "/api/schedules/412", () => json(drifted({ ...planARaw, name: "Plan A+" })));
    backend.on("GET", "/api/schedules/412", () => json(drifted({ ...planARaw, name: "Plan A+" })));
    backend.on("GET", "/api/schedules", () => json([drifted({ ...planARaw, name: "Plan A+" })]));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useRenameSchedule(), { backend, queryClient });

    let renamed: Schedule | null | undefined;
    await act(async () => {
      renamed = await result.current.mutateAsync({ scheduleId: 412, name: "Plan A+" });
    });

    expect(renamed).toBeNull();
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(1));
  });

  it("gives the term a first schedule once: the guard fails rather than invent an id, and a retry reads the list first", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    let lists = 0;
    backend.on("GET", "/api/schedules", () => {
      lists += 1;
      return json(lists === 1 ? [] : [drifted(CREATED)]);
    });
    backend.on("POST", "/api/schedules", () => json(drifted(CREATED)));
    const { result } = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend });

    await act(async () => {
      await expect(result.current.mutateAsync({ name: "Winter 2027" })).rejects.toMatchObject({ kind: "contract", status: 200 });
    });
    await act(async () => {
      await expect(result.current.mutateAsync({ name: "Winter 2027" })).rejects.toMatchObject({ kind: "contract", status: 200 });
    });
    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(1);
  });
});

describe("an older list request answering after a confirmed edit (D2)", () => {
  /**
   * A list request that started before the edit and answers, once the test releases it, with the
   * list from before. A slow removal (its DELETE never answers) is still running, so no refetch
   * follows the edit: only cancelling the older request keeps the edit in the cache.
   */
  const olderListRequest = async (backend: FakeBackend, before: readonly ApiSchedule[]) => {
    backend.on("DELETE", "/api/schedules/418/courses/5845", () => new Promise<Response>(() => undefined));
    const oldAnswer = deferred<unknown>();
    backend.on("GET", "/api/schedules", (call) => abortable(call, oldAnswer.promise.then((body) => json(body))));
    const queryClient = withList(before);
    const list = renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    // Read once, so the hook re-renders when it changes (TanStack tracks only the fields read).
    expect(list.result.current.isFetching).toBe(false);
    const removal = renderDataHook(() => useRemoveSection(), { backend, queryClient });
    act(() => removal.result.current.mutate({ scheduleId: 418, classNumber: 5845 }));
    await waitFor(() => expect(backend.callsTo("DELETE", "/api/schedules/418/courses/5845")).toHaveLength(1));
    act(() => {
      void list.result.current.refetch();
    });
    await waitFor(() => expect(list.result.current.isFetching).toBe(true));
    const [request] = backend.callsTo("GET", "/api/schedules");
    if (request === undefined) throw new Error("The list request was not sent");
    const releaseOldAnswer = async () => {
      oldAnswer.resolve(before);
      await waitFor(() => expect(list.result.current.isFetching).toBe(false));
    };
    return { queryClient, request, releaseOldAnswer };
  };

  const ids = (queryClient: ReturnType<typeof createTestQueryClient>) => cachedList(queryClient)?.map((schedule) => schedule.id);
  const [proposal] = chatResponseSchema.parse(withProposals).schedule_proposals.map(normalizeProposal);
  if (proposal === undefined) throw new Error("The fixture has proposals");

  it("keeps a new schedule (SC-13)", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules", () => json({ ...scheduleCreated, id: 500, name: "Plan C" }));
    const { queryClient, request, releaseOldAnswer } = await olderListRequest(backend, [backupRaw, planARaw]);
    const { result } = renderDataHook(() => useCreateSchedule(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ termCode: "1271", name: "Plan C" }));
    expect(request.signal?.aborted).toBe(true);
    await releaseOldAnswer();

    expect(ids(queryClient)).toEqual([500, 418, 412]);
  });

  it("keeps a new name (SC-09)", async () => {
    const backend = createFakeBackend();
    backend.on("PATCH", "/api/schedules/412", () => json({ ...planARaw, name: "Plan A+" }));
    const { queryClient, request, releaseOldAnswer } = await olderListRequest(backend, [backupRaw, planARaw]);
    const { result } = renderDataHook(() => useRenameSchedule(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ scheduleId: 412, name: "Plan A+" }));
    expect(request.signal?.aborted).toBe(true);
    await releaseOldAnswer();

    expect(cachedList(queryClient)?.find((schedule) => schedule.id === 412)?.name).toBe("Plan A+");
  });

  it("keeps a deleted schedule out (SC-12)", async () => {
    const backend = createFakeBackend();
    backend.on("DELETE", "/api/schedules/412", () => json({ detail: "Schedule not found" }, 404));
    const { queryClient, request, releaseOldAnswer } = await olderListRequest(backend, [backupRaw, planARaw]);
    const { result } = renderDataHook(() => useDeleteSchedule(), { backend, queryClient });

    await act(() => result.current.mutateAsync(412));
    expect(request.signal?.aborted).toBe(true);
    await releaseOldAnswer();

    expect(ids(queryClient)).toEqual([418]);
  });

  it("keeps the schedule an apply returned (PC-15)", async () => {
    const backend = createFakeBackend();
    const updated = { ...planARaw, name: "Plan A (updated)" };
    backend.on("POST", "/api/schedules/412/apply-changes", () =>
      json({ applied: [{ action: "add", course_id: "CS 341", success: true }], schedule: updated }),
    );
    const { queryClient, request, releaseOldAnswer } = await olderListRequest(backend, [backupRaw, planARaw]);
    const { result } = renderDataHook(() => useApplyChanges(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [proposal] }));
    expect(request.signal?.aborted).toBe(true);
    await releaseOldAnswer();

    expect(cachedList(queryClient)?.find((schedule) => schedule.id === 412)?.name).toBe("Plan A (updated)");
  });

  /** Renders an edit hook and runs it once. */
  const runEdit =
    <Variables,>(useEdit: () => { mutateAsync: (variables: Variables) => Promise<unknown> }, variables: Variables) =>
    async (options: { backend: FakeBackend; queryClient: ReturnType<typeof createTestQueryClient> }) => {
      const { result } = renderDataHook(useEdit, options);
      await act(() => result.current.mutateAsync(variables));
    };

  it.each([
    ["a creation", "POST", "/api/schedules", { ...scheduleCreated, id: 500 }, runEdit(useCreateSchedule, { termCode: "1271", name: "Plan C" })],
    ["a rename", "PATCH", "/api/schedules/412", planARaw, runEdit(useRenameSchedule, { scheduleId: 412, name: "Plan A+" })],
    ["a deletion", "DELETE", "/api/schedules/412", { deleted: true }, runEdit(useDeleteSchedule, 412)],
    [
      "an apply",
      "POST",
      "/api/schedules/412/apply-changes",
      { applied: [{ action: "add", course_id: "CS 341", success: true }], schedule: planARaw },
      runEdit(useApplyChanges, { scheduleId: 412, proposals: [proposal] }),
    ],
  ])("refetches the lists once %s settles, when no other edit is running (api-infra 5.4)", async (_name, method, path, body, run) => {
    const backend = createFakeBackend();
    backend.on(method, path, () => json(body));
    backend.on("GET", "/api/schedules", () => json([backupRaw, planARaw]));
    const queryClient = withList([backupRaw, planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });

    await run({ backend, queryClient });

    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(1));
  });
});

describe("removing sections (SC-35 to SC-37)", () => {
  it("takes the section out at once, and puts it back with a toast when the server refuses (SC-36)", async () => {
    const toast = vi.spyOn(notify, "error");
    const backend = createFakeBackend();
    const answer = deferred<Response>();
    backend.on("DELETE", "/api/schedules/412/courses/5607", () => answer.promise);
    backend.on("GET", "/api/schedules", () => json(schedulesFixture));
    const queryClient = withList([planARaw]);
    const { result } = renderDataHook(() => useRemoveSection(), { backend, queryClient });
    const before = sectionNumbers(cachedList(queryClient)?.[0]);

    act(() => result.current.mutate({ scheduleId: 412, classNumber: 5607 }));
    await waitFor(() => expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toContain(5607));

    answer.resolve(new Response("Internal Server Error", { status: 500 }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(sectionNumbers(cachedList(queryClient)?.[0])).toEqual(before);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("puts a section back once when a refetch already brought it back before the removal failed", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    const answer = deferred<Response>();
    backend.on("DELETE", "/api/schedules/412/courses/5607", () => answer.promise);
    // The first list request (a focus refetch) still finds the section; the settle refetch is held.
    backend.on("GET", "/api/schedules", () =>
      backend.callsTo("GET", "/api/schedules").length === 1 ? json([planARaw]) : new Promise<Response>(() => undefined),
    );
    const queryClient = withList([planARaw]);
    const list = renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useRemoveSection(), { backend, queryClient });
    act(() => result.current.mutate({ scheduleId: 412, classNumber: 5607 }));
    await waitFor(() => expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toContain(5607));
    await act(() => list.result.current.refetch());
    expect(sectionNumbers(cachedList(queryClient)?.[0])).toContain(5607);

    answer.resolve(new Response("Internal Server Error", { status: 500 }));
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(sectionNumbers(cachedList(queryClient)?.[0])?.filter((classNumber) => classNumber === 5607)).toEqual([5607]);
  });

  it("counts a section that is already gone as removed", async () => {
    const backend = createFakeBackend();
    backend.on("DELETE", "/api/schedules/412/courses/5607", () => json({ detail: "Course not in schedule" }, 404));
    backend.on("GET", "/api/schedules", () => json(schedulesFixture));
    const { result } = renderDataHook(() => useRemoveSection(), { backend, queryClient: withList([planARaw]) });
    await act(() => result.current.mutateAsync({ scheduleId: 412, classNumber: 5607 }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("refetches once after the last of several quick removals, so none comes back (BUG-41)", async () => {
    const backend = createFakeBackend();
    const first = deferred<Response>();
    backend.on("DELETE", "/api/schedules/412/courses/5607", () => first.promise);
    backend.on("DELETE", "/api/schedules/412/courses/5997", () => json({ deleted: true }));
    backend.on("GET", "/api/schedules", () => json([{ ...planARaw, courses: planARaw.courses.filter((row) => ![5607, 5997].includes(row.section_id)) }]));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const one = renderDataHook(() => useRemoveSection(), { backend, queryClient });
    const two = renderDataHook(() => useRemoveSection(), { backend, queryClient });

    act(() => one.result.current.mutate({ scheduleId: 412, classNumber: 5607 }));
    await act(() => two.result.current.mutateAsync({ scheduleId: 412, classNumber: 5997 }));
    expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(0);
    expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toContain(5997);

    first.resolve(json({ deleted: true }));
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(1));
    expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toEqual(expect.arrayContaining([5607]));
    expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toEqual(expect.arrayContaining([5997]));
  });

  it("removes every section of a course one request at a time, then refetches once (SC-37)", async () => {
    const backend = createFakeBackend();
    let running = 0;
    let mostAtOnce = 0;
    backend.on("DELETE", /^\/api\/schedules\/412\/courses\/\d+$/, async () => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await Promise.resolve();
      running -= 1;
      return json({ deleted: true });
    });
    backend.on("GET", "/api/schedules", () => json([{ ...planARaw, courses: planARaw.courses.filter((row) => row.course_id !== "CS 341") }]));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useRemoveCourse(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ schedule: PLAN_A, courseId: "CS 341" }));

    expect(backend.callsTo("DELETE", /courses/).map((call) => call.path)).toEqual([
      "/api/schedules/412/courses/5607",
      "/api/schedules/412/courses/5997",
    ]);
    expect(mostAtOnce).toBe(1);
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(1));
    expect(cachedList(queryClient)?.[0]?.entries.some((entry) => entry.section.courseId === "CS 341")).toBe(false);
  });

  it("ends in the server’s state when a course removal fails part way", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("DELETE", "/api/schedules/412/courses/5607", () => json({ deleted: true }));
    backend.on("DELETE", "/api/schedules/412/courses/5997", () => new Response("Internal Server Error", { status: 500 }));
    const serverKept = { ...planARaw, courses: planARaw.courses.filter((row) => row.section_id !== 5607) };
    backend.on("GET", "/api/schedules", () => json([serverKept]));
    const queryClient = withList([planARaw]);
    renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    const { result } = renderDataHook(() => useRemoveCourse(), { backend, queryClient });

    await act(async () => {
      await expect(result.current.mutateAsync({ schedule: PLAN_A, courseId: "CS 341" })).rejects.toMatchObject({ kind: "server" });
    });

    await waitFor(() => expect(sectionNumbers(cachedList(queryClient)?.[0])).toContain(5997));
    expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toContain(5607);
  });

  /**
   * A list refetch in flight whose answer, once the test releases it, is the list from before the
   * removal. Deletes never answer, so no settle refetch runs and only the cancellation can keep
   * the old answer out of the cache.
   */
  const refetchInFlight = async (backend: FakeBackend) => {
    const oldAnswer = deferred<unknown>();
    backend.on("GET", "/api/schedules", (call) => abortable(call, oldAnswer.promise.then((body) => json(body))));
    backend.on("DELETE", /^\/api\/schedules\/412\/courses\/\d+$/, () => new Promise<Response>(() => undefined));
    const queryClient = withList([planARaw]);
    const list = renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    expect(list.result.current.isFetching).toBe(false);
    act(() => {
      void list.result.current.refetch();
    });
    await waitFor(() => expect(list.result.current.isFetching).toBe(true));
    const [refetch] = backend.callsTo("GET", "/api/schedules");
    if (refetch === undefined) throw new Error("The refetch was not sent");
    return { queryClient, list, refetch, releaseOldAnswer: () => oldAnswer.resolve([planARaw]) };
  };

  it("cancels a list refetch already in flight, so its older answer cannot bring a removed section back (SC-36)", async () => {
    const backend = createFakeBackend();
    const { queryClient, list, refetch, releaseOldAnswer } = await refetchInFlight(backend);
    const { result } = renderDataHook(() => useRemoveSection(), { backend, queryClient });

    act(() => result.current.mutate({ scheduleId: 412, classNumber: 5607 }));
    await waitFor(() => expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toContain(5607));
    expect(refetch.signal?.aborted).toBe(true);

    releaseOldAnswer();
    await waitFor(() => expect(list.result.current.isFetching).toBe(false));
    expect(sectionNumbers(cachedList(queryClient)?.[0])).not.toContain(5607);
  });

  it("cancels a list refetch already in flight before removing a course (SC-37)", async () => {
    const backend = createFakeBackend();
    const { queryClient, list, refetch, releaseOldAnswer } = await refetchInFlight(backend);
    const { result } = renderDataHook(() => useRemoveCourse(), { backend, queryClient });
    const hasCs341 = () => cachedList(queryClient)?.[0]?.entries.some((entry) => entry.section.courseId === "CS 341");

    act(() => result.current.mutate({ schedule: PLAN_A, courseId: "CS 341" }));
    await waitFor(() => expect(hasCs341()).toBe(false));
    expect(refetch.signal?.aborted).toBe(true);

    releaseOldAnswer();
    await waitFor(() => expect(list.result.current.isFetching).toBe(false));
    expect(hasCs341()).toBe(false);
  });
});

describe("useApplyChanges (PC-12 to PC-15)", () => {
  const proposals = chatResponseSchema.parse(withProposals).schedule_proposals.map(normalizeProposal);

  it("sends only what can change something, reports per proposal and puts the new schedule in the cache", async () => {
    const backend = createFakeBackend();
    const updated = { ...planARaw, name: "Plan A (updated)" };
    backend.on("POST", "/api/schedules/412/apply-changes", () =>
      json({
        applied: [
          { action: "add", course_id: "CS 341", success: true },
          { action: "add", course_id: "CS 341", success: false, error: "400: {'error': 'term_mismatch'" },
        ],
        schedule: updated,
      }),
    );
    const queryClient = withList([planARaw]);
    const { result } = renderDataHook(() => useApplyChanges(), { backend, queryClient });
    const [first, second] = proposals;
    if (first === undefined || second === undefined) throw new Error("The fixture has two proposals");
    const unsupported = { ...first, action: "unknown" as const };

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [first, unsupported, second] }));

    expect(backend.calls[0]?.body).toEqual({
      changes: [expect.objectContaining({ action: "add", section_id: 5891 }), expect.objectContaining({ action: "add", section_id: 5999 })],
    });
    if (outcome.kind !== "answered") throw new Error("The server's answer was readable");
    expect(outcome.results.map((entry) => (entry.outcome === "failed" ? `failed:${entry.failure}` : entry.outcome))).toEqual([
      "applied",
      "notApplicable",
      "failed:termMismatch",
    ]);
    expect(cachedList(queryClient)?.[0]?.name).toBe("Plan A (updated)");
  });

  it("sends nothing when no proposal can be applied", async () => {
    const backend = createFakeBackend();
    const { result } = renderDataHook(() => useApplyChanges(), { backend });
    const [first] = proposals;
    if (first === undefined) throw new Error("The fixture has proposals");

    const outcome = await act(() => result.current.mutateAsync({ scheduleId: 412, proposals: [{ ...first, section: null }] }));

    expect(backend.calls).toHaveLength(0);
    expect(outcome).toEqual({ kind: "answered", results: [{ proposal: { ...first, section: null }, outcome: "notApplicable" }], schedule: null, certain: true });
  });
});

describe("useEnsureDefaultSchedule (SC-02, SC-03, AS-11)", () => {
  /**
   * The server side of schedules: one list per account (told apart by its token) and term, so a
   * second creation would be visible. `createFailures` makes that many creations fail with a 500.
   */
  function stateful(backend: FakeBackend) {
    const saved: { owner: string; schedule: ApiSchedule }[] = [];
    const server = { saved, createFailures: 0 };
    const ownerOf = (call: RecordedCall) => call.headers.get("Authorization") ?? "";
    let nextId = 700;
    backend.on("GET", "/api/schedules", (call) =>
      json(
        server.saved
          .filter(({ owner, schedule }) => owner === ownerOf(call) && schedule.term === call.url.searchParams.get("term"))
          .map(({ schedule }) => schedule),
      ),
    );
    backend.on("POST", "/api/schedules", async (call) => {
      await Promise.resolve();
      if (server.createFailures > 0) {
        server.createFailures -= 1;
        return new Response("Internal Server Error", { status: 500 });
      }
      const body = z.object({ name: z.string(), term: z.string() }).parse(call.body);
      const created = { ...CREATED, id: nextId, name: body.name, term: body.term };
      nextId += 1;
      server.saved.unshift({ owner: ownerOf(call), schedule: created });
      return json(created);
    });
    return server;
  }

  const savedIds = (server: ReturnType<typeof stateful>) => server.saved.map(({ schedule }) => schedule.id);

  it("creates exactly one schedule for concurrent callers in a tab, and fills the list", async () => {
    const backend = createFakeBackend();
    const server = stateful(backend);
    const queryClient = createTestQueryClient();
    const page = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend, queryClient });
    const adder = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend, queryClient });

    const [fromPage, fromAdder, again] = await act(() =>
      Promise.all([
        page.result.current.mutateAsync({ name: "Winter 2027" }),
        adder.result.current.mutateAsync({ name: "My First Schedule" }),
        page.result.current.mutateAsync({ name: "Winter 2027" }),
      ]),
    );

    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(1);
    expect(savedIds(server)).toEqual([fromPage.id]);
    expect([fromAdder.id, again.id]).toEqual([fromPage.id, fromPage.id]);
    expect(cachedList(queryClient)?.map((schedule) => schedule.name)).toEqual(["Winter 2027"]);
  });

  it("keeps the list it wrote when an older list request answers afterwards (D2)", async () => {
    const backend = createFakeBackend();
    const server = stateful(backend);
    const oldAnswer = deferred<unknown>();
    // The page's own refetch, sent before the schedule existed, is held; later reads see the server.
    backend.on("GET", "/api/schedules", (call) =>
      backend.callsTo("GET", "/api/schedules").length === 1
        ? abortable(call, oldAnswer.promise.then((body) => json(body)))
        : json(server.saved.map(({ schedule }) => schedule)),
    );
    const queryClient = withList([]);
    const list = renderDataHook(() => useSchedules("1271"), { backend, queryClient });
    expect(list.result.current.isFetching).toBe(false);
    act(() => {
      void list.result.current.refetch();
    });
    await waitFor(() => expect(list.result.current.isFetching).toBe(true));
    const [request] = backend.callsTo("GET", "/api/schedules");
    const { result } = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend, queryClient });

    const created = await act(() => result.current.mutateAsync({ name: "Winter 2027" }));
    expect(request?.signal?.aborted).toBe(true);
    oldAnswer.resolve([]);
    await waitFor(() => expect(list.result.current.isFetching).toBe(false));

    expect(cachedList(queryClient)?.map((schedule) => schedule.id)).toEqual([created.id]);
  });

  it("uses an existing schedule instead of creating one", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/schedules", () => json(schedulesFixture));
    const { result } = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend });
    const schedule = await act(() => result.current.mutateAsync({ name: "Winter 2027" }));
    expect(schedule.id).toBe(418);
    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(0);
  });

  it("lets a creation that failed be tried again in the same tab", async () => {
    const backend = createFakeBackend();
    const server = stateful(backend);
    server.createFailures = 1;
    const { result } = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend });

    await act(async () => {
      await expect(result.current.mutateAsync({ name: "Winter 2027" })).rejects.toMatchObject({ kind: "server" });
    });
    const schedule = await act(() => result.current.mutateAsync({ name: "Winter 2027" }));

    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(2);
    expect(savedIds(server)).toEqual([schedule.id]);
  });

  it("creates a new schedule after the student deleted the one it returned", async () => {
    const backend = createFakeBackend();
    const server = stateful(backend);
    const { result } = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend });
    const first = await act(() => result.current.mutateAsync({ name: "Winter 2027" }));

    server.saved.splice(0);
    const second = await act(() => result.current.mutateAsync({ name: "Winter 2027" }));

    expect(second.id).not.toBe(first.id);
    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(2);
    expect(savedIds(server)).toEqual([second.id]);
  });

  it("creates one schedule across two tabs, by reading the list again inside a Web Lock", async () => {
    const held = new Map<string, Promise<unknown>>();
    const request = vi.fn((name: string, task: () => Promise<unknown>) => {
      const previous = held.get(name) ?? Promise.resolve();
      const run = previous.then(task, task);
      held.set(name, run.catch(() => undefined));
      return run;
    });
    vi.stubGlobal("navigator", { ...navigator, locks: { request } });
    const backend = createFakeBackend();
    stateful(backend);
    // Two tabs: separate query clients (so separate in-tab guards), one server.
    const firstTab = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend });
    const secondTab = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend });

    const [a, b] = await act(() =>
      Promise.all([firstTab.result.current.mutateAsync({ name: "Winter 2027" }), secondTab.result.current.mutateAsync({ name: "Winter 2027" })]),
    );

    expect(request).toHaveBeenCalledWith("goodbyequest:default-schedule:user-a:1271", expect.any(Function));
    expect(backend.callsTo("POST", "/api/schedules")).toHaveLength(1);
    expect(backend.callsTo("GET", "/api/schedules")).toHaveLength(2);
    expect(b.id).toBe(a.id);
  });

  it("guards each user and term on its own", async () => {
    const backend = createFakeBackend();
    stateful(backend);
    const queryClient = createTestQueryClient();
    const otherStudent = testSession({ user: { ...TEST_USER, id: "user-b" }, getToken: () => Promise.resolve("token-b") });
    const winter = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend, queryClient });
    const spring = renderDataHook(() => useEnsureDefaultSchedule("1275"), { backend, queryClient });
    const otherWinter = renderDataHook(() => useEnsureDefaultSchedule("1271"), { backend, queryClient, session: otherStudent });

    await act(() =>
      Promise.all([
        winter.result.current.mutateAsync({ name: "Winter 2027" }),
        spring.result.current.mutateAsync({ name: "Spring 2027" }),
        otherWinter.result.current.mutateAsync({ name: "Winter 2027" }),
      ]),
    );

    const creations = backend.callsTo("POST", "/api/schedules").map((call) => [call.headers.get("Authorization"), call.body]);
    expect(creations).toHaveLength(3);
    expect(creations).toEqual(
      expect.arrayContaining([
        ["Bearer token-a", { name: "Winter 2027", term: "1271" }],
        ["Bearer token-a", { name: "Spring 2027", term: "1275" }],
        ["Bearer token-b", { name: "Winter 2027", term: "1271" }],
      ]),
    );
  });
});
