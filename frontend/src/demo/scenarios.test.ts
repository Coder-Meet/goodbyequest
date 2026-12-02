import { describe, expect, it } from "vitest";
import { callApi } from "@/test/api";
import { demoBackend, server } from "@/test/server";
import { createDemoBackend, type DemoBackendOptions } from "./backend";
import {
  rawAiAssist,
  rawAiMessages,
  rawApplyResult,
  rawChatResponse,
  rawHealth,
  rawObjectError,
  rawSectionsList,
  rawTerms,
  rawThreadDetail,
  rawThreadSummary,
  rawUsage,
} from "./contract";
import errorResponses from "./fixtures/authed/error-responses.json";
import warmingUpFixture from "./fixtures/authed/chat-message-response-warming-up.json";
import { CHAT_ERROR_REPLY } from "./handlers/chat";
import { AGENT_WARM_UP_MS } from "./handlers/context";
import { AGENT_TIMEOUT_REPLY } from "./handlers/limits";
import { BE01_ERROR_REPLY } from "./handlers/schedules";
import { RATE_LIMIT, slowDelay } from "./handlers/transport";
import { parseScenario, SCENARIOS, scenarioProfile } from "./scenarios";

/** A backend of its own (for a controlled clock or sleep), placed in front of the shared one for this test. */
function useBackend(options: DemoBackendOptions) {
  const backend = createDemoBackend(options);
  server.use(...backend.handlers);
  return backend;
}

/** A clock the test moves by hand. */
function manualClock(start = "2026-11-19T15:00:00Z") {
  let now = new Date(start).getTime();
  return { now: () => new Date(now), advance: (milliseconds: number) => (now += milliseconds) };
}

describe("scenario names", () => {
  it("are all known, and anything else is null", () => {
    for (const scenario of SCENARIOS) expect(parseScenario(scenario)).toBe(scenario);
    expect(parseScenario("Default")).toBeNull();
    expect(parseScenario(null)).toBeNull();
  });

  it("each change something the default does not, except the default itself", () => {
    const baseline = JSON.stringify(scenarioProfile("default"));
    for (const scenario of SCENARIOS.filter((name) => name !== "default")) {
      expect(JSON.stringify(scenarioProfile(scenario)), scenario).not.toBe(baseline);
    }
  });
});

describe("default, posted and sparse", () => {
  it("default is production's term 1271 after the repair, with a second term; posted adds rooms and instructors; sparse is the morning's capture", async () => {
    const defaultTerms = rawTerms.parse((await callApi("/api/terms", { token: null })).body);
    const defaultSections = rawSectionsList.parse((await callApi("/api/courses/CS%20341/sections", { token: null })).body);
    demoBackend.reset("posted");
    const postedSections = rawSectionsList.parse((await callApi("/api/courses/CS%20341/sections", { token: null })).body);
    demoBackend.reset("sparse");
    const sparseTerms = rawTerms.parse((await callApi("/api/terms", { token: null })).body);
    const sparseSections = rawSectionsList.parse((await callApi("/api/courses/CS%20341/sections", { token: null })).body);

    expect(defaultTerms.terms).toHaveLength(2);
    expect(sparseTerms.terms.map((term) => term.term_code)).toEqual(["1271"]);
    expect(defaultSections.sections[0]).toMatchObject({
      section_code: "LEC 001",
      component: "LEC",
      day_pattern: "TTh",
      start_time: "10:00",
      professor: "TBA",
      location: "UW U",
      date_start: "2027-01-11",
    });
    expect(postedSections.sections[0]).toMatchObject({ section_code: "LEC 001", professor: "Trevor Brown", location: "MC 2065", date_start: "2027-01-11" });
    expect(sparseSections.sections[0]).toMatchObject({ section_code: "1", professor: "TBA", location: "UW U", date_start: null });
  });
});

describe("empty", () => {
  it("is a new student: nothing saved, no term chosen, no usage", async () => {
    demoBackend.reset("empty");
    expect((await callApi("/api/schedules")).body).toEqual([]);
    expect((await callApi("/api/watchlist")).body).toEqual([]);
    expect((await callApi("/api/chat/threads")).body).toEqual([]);
    expect((await callApi("/api/schedules/412/ai-threads")).status).toBe(404);
    expect((await callApi("/api/auth/profile")).body).toMatchObject({ selected_term: null, program: null, year: null });
    expect(rawTerms.parse((await callApi("/api/terms")).body).current_term).toBe("1271");
    expect((await callApi("/api/chat/usage")).body).toMatchObject({ total_spend_usd: 0, total_queries: 0, chat_threads_used: 0 });
  });
});

describe("errors", () => {
  it("answers every request with the plain-text 500, except the terms the gate needs", async () => {
    demoBackend.reset("errors");
    for (const path of ["/api/schedules", "/api/courses/search?q=CS", "/api/chat/threads", "/health"]) {
      const { status, headers, body } = await callApi(path);
      expect([status, body], path).toEqual([500, errorResponses["500-unhandled"].body]);
      expect(headers.get("Content-Type")).toMatch(/^text\/plain/);
    }
    expect((await callApi("/api/terms")).status).toBe(200);
  });
});

describe("offline-ish", () => {
  it("fails every request before a response arrives, except the terms", async () => {
    demoBackend.reset("offline-ish");
    await expect(fetch("/api/courses/search?q=CS")).rejects.toThrow(TypeError);
    expect((await callApi("/api/terms")).status).toBe(200);
  });
});

describe("slow", () => {
  it("delays every API response by 2 to 5 seconds, and nothing else", async () => {
    const waits: number[] = [];
    const backend = useBackend({ scenario: "slow", sleep: (milliseconds) => Promise.resolve(void waits.push(milliseconds)) });
    expect(backend.scenario()).toBe("slow");
    await callApi("/api/terms");
    await callApi("/api/courses/CS%20341/seats");
    expect(waits).toEqual([slowDelay(1), slowDelay(2)]);
    for (let request = 1; request < 200; request += 1) {
      expect(slowDelay(request)).toBeGreaterThanOrEqual(2_000);
      expect(slowDelay(request)).toBeLessThanOrEqual(5_000);
    }
  });

  it("does not wait at all in the default scenario", async () => {
    const waits: number[] = [];
    useBackend({ sleep: (milliseconds) => Promise.resolve(void waits.push(milliseconds)) });
    await callApi("/api/terms");
    expect(waits).toEqual([]);
  });
});

describe("rate-limited", () => {
  it("answers 429 with Retry-After once a category's budget is spent, and lets it through after the window", async () => {
    const clock = manualClock();
    useBackend({ scenario: "rate-limited", now: clock.now });
    for (let request = 0; request < RATE_LIMIT.requests; request += 1) {
      expect((await callApi("/api/courses/CS%20341/sections", { token: null })).status).toBe(200);
    }
    const limited = await callApi("/api/courses/CS%20479/seats", { token: null });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe(String(RATE_LIMIT.windowSeconds));
    expect(limited.body).toEqual({ detail: `Rate limit exceeded. Max ${RATE_LIMIT.requests} requests per ${RATE_LIMIT.windowSeconds}s for sections.` });
    // Another category has its own budget.
    expect((await callApi("/api/courses/search?q=CS", { token: null })).status).toBe(200);
    clock.advance(RATE_LIMIT.windowSeconds * 1000 + 1);
    expect((await callApi("/api/courses/CS%20479/seats", { token: null })).status).toBe(200);
  });
});

describe("expired-session", () => {
  it("answers every authenticated request with 401 Token expired, however often the token is refreshed", async () => {
    demoBackend.reset("expired-session");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { status, headers, body } = await callApi("/api/schedules");
      expect([status, body]).toEqual([401, errorResponses["401-token-expired"].body]);
      expect(headers.get("X-Token-Expired")).toBe("true");
    }
  });

  it("leaves public reads and the optional-auth terms working", async () => {
    demoBackend.reset("expired-session");
    expect((await callApi("/api/courses/CS%20341/sections")).status).toBe(200);
    expect(rawTerms.parse((await callApi("/api/terms")).body).current_term).toBe("1271");
  });
});

describe("ai-limit", () => {
  it("refuses a new chat with thread_count_limit and the locked thread with thread_locked", async () => {
    demoBackend.reset("ai-limit");
    const threads = rawThreadSummary.array().parse((await callApi("/api/chat/threads")).body);
    expect(threads).toHaveLength(30);
    expect(threads.filter((thread) => thread.is_locked)).toHaveLength(1);
    const newChat = await callApi("/api/chat/threads", { method: "POST", body: {} });
    expect([newChat.status, newChat.body]).toEqual([429, errorResponses["429-thread-count-limit"].body]);
    const locked = threads.find((thread) => thread.is_locked);
    const lockedSend = await callApi("/api/chat/message", { method: "POST", body: { message: "Hi", thread_id: locked?.id } });
    expect([lockedSend.status, lockedSend.body]).toEqual([429, errorResponses["429-thread-locked"].body]);
  });

  it("answers one more message, which locks its thread and crosses the spending cap; the next AI call hits the cap", async () => {
    demoBackend.reset("ai-limit");
    const almostFull = rawThreadSummary.array().parse((await callApi("/api/chat/threads")).body).find((thread) => thread.title === "Planning my 3A term");
    const last = rawChatResponse.parse((await callApi("/api/chat/message", { method: "POST", body: { message: "Last one", thread_id: almostFull?.id } })).body);
    expect(last).toMatchObject({ is_locked: true, messages_remaining: 0 });
    const capped = await callApi("/api/chat/message", { method: "POST", body: { message: "Hi", thread_id: 9301 } });
    expect(capped.status).toBe(429);
    expect(rawObjectError.parse(capped.body).detail).toMatchObject({ error: "ai_spending_limit", limit: 5 });
    const schedule = await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Hi", thread_id: 9310 } });
    expect(rawObjectError.parse(schedule.body).detail.error).toBe("ai_spending_limit");
  });

  it("refuses a new Schedule AI thread with thread_count_limit", async () => {
    demoBackend.reset("ai-limit");
    const created = await callApi("/api/schedules/418/ai-threads", { method: "POST" });
    expect(created.status).toBe(429);
    expect(rawObjectError.parse(created.body).detail).toMatchObject({ error: "thread_count_limit", threads_used: 30, limit: 30 });
  });
});

describe("schedule-ai-down (BE-01)", () => {
  it("saves the question and the error reply in a new thread, then answers the plain-text 500", async () => {
    demoBackend.reset("schedule-ai-down");
    const { status, body } = await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Fix my conflict" } });
    expect([status, body]).toEqual([500, "Internal Server Error"]);
    const [thread] = rawThreadSummary.array().parse((await callApi("/api/chat/threads?thread_type=schedule_ai")).body);
    expect(thread).toMatchObject({ id: 9322, message_count: 2 });
    const messages = rawAiMessages.parse((await callApi("/api/schedules/412/ai-threads/9322/messages")).body);
    expect(messages.messages.map((message) => message.content)).toEqual(["Fix my conflict", BE01_ERROR_REPLY]);
  });

  it("charges nothing", async () => {
    demoBackend.reset("schedule-ai-down");
    const before = rawUsage.parse((await callApi("/api/chat/usage")).body);
    await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Hi", thread_id: 9310 } });
    expect(rawUsage.parse((await callApi("/api/chat/usage")).body)).toMatchObject({ total_spend_usd: before.total_spend_usd, schedule_messages_used: 2 });
  });
});

describe("apply-partial", () => {
  it("fails the first change that adds a section, applies the rest, and still answers 200", async () => {
    demoBackend.reset("apply-partial");
    await callApi("/api/schedules/418/courses/5845", { method: "DELETE" });
    const changes = [
      { action: "add", course_id: "CS 341", section_id: 5891 },
      { action: "add", course_id: "CS 341", section_id: 5999 },
    ];
    const { status, body } = await callApi("/api/schedules/418/apply-changes", { method: "POST", body: { changes } });
    expect(status).toBe(200);
    const result = rawApplyResult.parse(body);
    expect(result.applied.map((change) => change.success)).toEqual([false, true]);
    expect(result.applied[0]?.code).toBe("term_mismatch");
    expect(result.schedule.courses.map((row) => row.section_id)).toContain(5999);
  });
});

describe("warming-up", () => {
  it("answers chat with the backend's warm-up reply and saves nothing, until the agent has loaded", async () => {
    const clock = manualClock();
    useBackend({ scenario: "warming-up", now: clock.now });
    const early = await callApi("/api/chat/message", { method: "POST", body: { message: "Hi" } });
    expect(early.body).toEqual(warmingUpFixture);
    const echoed = rawChatResponse.parse((await callApi("/api/chat/message", { method: "POST", body: { message: "Hi", thread_id: 9301 } })).body);
    expect(echoed).toMatchObject({ thread_id: 9301, message_id: 0, model: "warming-up", messages_remaining: -1 });
    expect(rawHealth.parse((await callApi("/health")).body)).toMatchObject({ status: "degraded", agent_ready: false });
    expect((await callApi("/api/chat/threads")).body).toHaveLength(3);

    clock.advance(AGENT_WARM_UP_MS);
    const answered = rawChatResponse.parse((await callApi("/api/chat/message", { method: "POST", body: { message: "Hi", thread_id: 9301 } })).body);
    expect(answered.model).toBe("gemini-2.0-flash");
    expect(rawHealth.parse((await callApi("/health")).body).status).toBe("ok");
  });

  it("leaves Schedule AI alone, since only chat checks the agent", async () => {
    useBackend({ scenario: "warming-up" });
    expect(rawAiAssist.parse((await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Hi" } })).body).thread_id).toBe(9322);
  });
});

/** The reworked backend's turn statuses (HTTP 200 with `status`; the turn stored, counted against nothing). */
describe("ai-error, ai-timeout and ai-step-limit", () => {
  const ask = async (body: Record<string, unknown>) => rawChatResponse.parse((await callApi("/api/chat/message", { method: "POST", body })).body);
  const assist = async (message: string, threadId?: number) =>
    rawAiAssist.parse((await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message, ...(threadId === undefined ? {} : { thread_id: threadId }) } })).body);

  it("ends the first chat turn with status error and the server’s sentence, stores both messages so, counts nothing, then answers", async () => {
    demoBackend.reset("ai-error");
    const before = rawThreadDetail.parse((await callApi("/api/chat/threads/9301")).body);
    const failed = await ask({ message: "Which sections fit?", thread_id: 9301 });
    expect(failed).toMatchObject({ status: "error", ai_response: CHAT_ERROR_REPLY, schedule_proposals: [], messages_remaining: before.messages_remaining, term: "1271" });
    const thread = rawThreadDetail.parse((await callApi("/api/chat/threads/9301")).body);
    expect(thread.messages.slice(-2).map((message) => [message.role, message.status])).toEqual([
      ["user", "error"],
      ["assistant", "error"],
    ]);
    expect(thread.messages.at(-1)?.id).toBe(failed.message_id);
    expect(thread.messages_remaining).toBe(before.messages_remaining);
    const answered = await ask({ message: "Which sections fit?", thread_id: 9301 });
    expect(answered).toMatchObject({ status: "ok", messages_remaining: before.messages_remaining - 1 });
  });

  it("ends the first Schedule AI turn with status error, no proposals and the turn stored, then answers", async () => {
    demoBackend.reset("ai-error");
    const failed = await assist("Resolve conflicts", 9310);
    expect(failed).toMatchObject({ status: "error", proposed_changes: [], actions: [], thread_id: 9310 });
    const messages = rawAiMessages.parse((await callApi("/api/schedules/412/ai-threads/9310/messages")).body).messages;
    expect(messages.slice(-2).map((message) => message.status)).toEqual(["error", "error"]);
    expect(await assist("Resolve conflicts", 9310)).toMatchObject({ status: "ok" });
  });

  it("ends the first turn of each kind at the server’s deadline in ai-timeout", async () => {
    demoBackend.reset("ai-timeout");
    expect(await ask({ message: "A long question", thread_id: 9301 })).toMatchObject({ status: "timeout", ai_response: AGENT_TIMEOUT_REPLY });
    expect(await assist("Resolve conflicts")).toMatchObject({ status: "timeout", response: AGENT_TIMEOUT_REPLY });
  });

  it("answers every chat turn at the step limit in ai-step-limit, uncounted, and leaves Schedule AI answering", async () => {
    demoBackend.reset("ai-step-limit");
    const before = rawThreadDetail.parse((await callApi("/api/chat/threads/9301")).body).messages_remaining;
    const stopped = await ask({ message: "Compare every CS course", thread_id: 9301 });
    expect(stopped.status).toBe("step_limit");
    expect(stopped.ai_response).not.toBe("");
    expect(stopped.messages_remaining).toBe(before);
    expect((await assist("Resolve conflicts")).status).toBe("ok");
  });

  it("says ok everywhere in the default scenario", async () => {
    demoBackend.reset("default");
    expect((await ask({ message: "Hi", thread_id: 9301 })).status).toBe("ok");
    expect((await assist("Resolve conflicts")).status).toBe("ok");
  });
});
