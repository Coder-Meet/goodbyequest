import { describe, expect, it } from "vitest";
import {
  rawAiThreadSummary,
  rawChatResponse,
  rawCourse,
  rawObjectError,
  rawProposal,
  rawSchedule,
  rawScheduleSection,
  rawSection,
  rawStringError,
  rawThreadDetail,
  rawThreadSummary,
  rawUsage,
  rawValidationError,
  rawWatchlistItem,
} from "@/demo/contract";
import {
  buildAiThreadSummary,
  buildChatResponse,
  buildCourse,
  buildProposal,
  buildSchedule,
  buildScheduleSection,
  buildSection,
  buildThreadDetail,
  buildThreadSummary,
  buildUsage,
  buildWatchlistItem,
  errorResponses,
} from "./factories";

describe("factories", () => {
  it.each([
    ["buildSection", rawSection, buildSection],
    ["buildCourse", rawCourse, buildCourse],
    ["buildScheduleSection", rawScheduleSection, buildScheduleSection],
    ["buildSchedule", rawSchedule, buildSchedule],
    ["buildProposal", rawProposal, buildProposal],
    ["buildWatchlistItem", rawWatchlistItem, buildWatchlistItem],
    ["buildThreadSummary", rawThreadSummary, buildThreadSummary],
    ["buildThreadDetail", rawThreadDetail, buildThreadDetail],
    ["buildChatResponse", rawChatResponse, buildChatResponse],
    ["buildAiThreadSummary", rawAiThreadSummary, buildAiThreadSummary],
    ["buildUsage", rawUsage, buildUsage],
  ] as const)("%s builds a body the strict contract accepts", (_name, schema, build) => {
    expect(schema.safeParse(build()).success).toBe(true);
  });

  it("apply overrides on top of the defaults", () => {
    expect(buildSection({ day_pattern: "R", start_time: null })).toMatchObject({ id: 5607, day_pattern: "R", start_time: null });
  });
});

describe("errorResponses", () => {
  it("build each error shape the backend sends", async () => {
    const detail = errorResponses.detail(404, "Schedule not found");
    expect([detail.status, rawStringError.parse(await detail.json())]).toEqual([404, { detail: "Schedule not found" }]);

    const coded = errorResponses.coded(429, "thread_locked", "Locked.");
    expect(rawObjectError.parse(await coded.json()).detail).toEqual({ error: "thread_locked", message: "Locked." });

    const validation = errorResponses.validation([{ type: "missing", loc: ["body", "message"], msg: "Field required", input: {} }]);
    expect(rawValidationError.safeParse(await validation.json()).success).toBe(true);

    const internal = errorResponses.internal();
    expect([internal.status, internal.headers.get("Content-Type"), await internal.text()]).toEqual([500, "text/plain; charset=utf-8", "Internal Server Error"]);

    const limited = errorResponses.rateLimited(5);
    expect([limited.status, limited.headers.get("Retry-After")]).toEqual([429, "5"]);

    expect(errorResponses.network().type).toBe("error");
  });
});
