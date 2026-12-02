import { describe, expect, it } from "vitest";
import { callApi } from "@/test/api";
import { demoBackend } from "@/test/server";
import { rawApplyResult, rawChatResponse, rawObjectError, rawThreadDetail, rawThreadSummary, rawUpload, rawUsage, rawValidationError } from "../contract";
import createThreadFixture from "../fixtures/authed/chat-thread-create-response.json";
import thread9254Fixture from "../fixtures/authed/chat-thread-9254-breadth-electives.json";
import thread9288Fixture from "../fixtures/authed/chat-thread-9288-cs341-sections-with-proposal.json";
import thread9301Fixture from "../fixtures/authed/chat-thread-9301-cs479-prereqs.json";
import threadsFixture from "../fixtures/authed/chat-threads.json";
import usageFixture from "../fixtures/authed/chat-usage.json";
import errorResponses from "../fixtures/authed/error-responses.json";
import { addMessage } from "./chat";

const send = async (body: Record<string, unknown>) => callApi("/api/chat/message", { method: "POST", body });

describe("chat threads", () => {
  it("reproduce the authed fixtures: list, three threads and usage", async () => {
    expect((await callApi("/api/chat/threads")).body).toEqual(threadsFixture);
    for (const fixture of [thread9254Fixture, thread9288Fixture, thread9301Fixture]) {
      expect((await callApi(`/api/chat/threads/${fixture.id}`)).body).toEqual(fixture);
    }
    expect((await callApi("/api/chat/usage")).body).toEqual(usageFixture);
  });

  it("are created with the given title, or New Chat, and the next id", async () => {
    const created = await callApi("/api/chat/threads", { method: "POST", body: { title: createThreadFixture.title } });
    expect(rawThreadSummary.parse(created.body)).toMatchObject({ id: createThreadFixture.id, title: createThreadFixture.title, message_count: 0, is_locked: false, thread_type: "chat" });
    const untitled = rawThreadSummary.parse((await callApi("/api/chat/threads", { method: "POST", body: {} })).body);
    expect(untitled.title).toBe("New Chat");
    // The field is `Optional[str] = "New Chat"`, so an explicit null is stored as sent.
    const nullTitle = rawThreadSummary.parse((await callApi("/api/chat/threads", { method: "POST", body: { title: null } })).body);
    expect(nullTitle.title).toBeNull();
  });

  it("keep their list order when a message arrives, because only the thread row's own changes count", async () => {
    await send({ message: "What about CS 341?", thread_id: 9254 });
    const ids = rawThreadSummary.array().parse((await callApi("/api/chat/threads")).body).map((thread) => thread.id);
    expect(ids).toEqual([9301, 9288, 9254]);
  });

  it("are deleted with their messages; usage drops those messages but keeps the spend", async () => {
    const before = rawUsage.parse((await callApi("/api/chat/usage")).body);
    expect((await callApi("/api/chat/threads/9254", { method: "DELETE" })).body).toEqual({ deleted: true });
    const missing = await callApi("/api/chat/threads/9254");
    expect([missing.status, missing.body]).toEqual([404, errorResponses["404-thread"].body]);
    const after = rawUsage.parse((await callApi("/api/chat/usage")).body);
    expect(after).toMatchObject({ chat_threads_used: 2, chat_messages_used: before.chat_messages_used - 2, total_spend_usd: before.total_spend_usd });
  });

  it("list Schedule AI threads when asked", async () => {
    const threads = rawThreadSummary.array().parse((await callApi("/api/chat/threads?thread_type=schedule_ai")).body);
    expect(threads.map((thread) => [thread.id, thread.thread_type])).toEqual([[9310, "schedule_ai"]]);
  });
});

describe("POST /api/chat/message", () => {
  it("answers in the raw shape, saves both messages, counts usage and reports what is left", async () => {
    const reply = rawChatResponse.parse((await send({ message: "Which CS 479 sections have space?", thread_id: 9301 })).body);
    expect(reply).toMatchObject({ thread_id: 9301, message_id: 48405, model: "gemini-2.0-flash", is_locked: false, messages_remaining: 11 });
    expect(reply.referenced_courses.map((course) => course.course_id)).toEqual(["CS 479"]);
    const thread = rawThreadDetail.parse((await callApi("/api/chat/threads/9301")).body);
    expect(thread.messages.slice(-2).map((message) => [message.id, message.role])).toEqual([
      [48404, "user"],
      [48405, "assistant"],
    ]);
    expect(thread.messages.at(-1)?.tool_calls).toEqual(reply.tool_calls);
    const usage = rawUsage.parse((await callApi("/api/chat/usage")).body);
    expect(usage).toMatchObject({ total_queries: usageFixture.total_queries + 1, chat_messages_used: usageFixture.chat_messages_used + 1 });
    expect(usage.total_spend_usd).toBeGreaterThan(usageFixture.total_spend_usd);
  });

  it("proposes sections that apply-changes accepts, when asked to add a course", async () => {
    const reply = rawChatResponse.parse((await send({ message: "Add CS 341 to my schedule", thread_id: 9288 })).body);
    expect(reply.schedule_proposals.map((proposal) => [proposal.action, proposal.section_id, proposal.section_code])).toEqual([
      ["add", 5891, "LEC 003"],
      ["add", 5999, "TUT 103"],
    ]);
    expect(reply.tool_calls.map((call) => call.tool_name)).toEqual(["sql_quest_sections_for_course", "propose_schedule_changes"]);
    await callApi("/api/schedules/418/courses/5845", { method: "DELETE" });
    const applied = rawApplyResult.parse(
      (await callApi("/api/schedules/418/apply-changes", { method: "POST", body: { changes: reply.schedule_proposals } })).body,
    );
    expect(applied.applied.every((change) => change.success)).toBe(true);
    expect(applied.schedule.courses.filter((row) => row.course_id === "CS 341").map((row) => [row.section_id, row.start_time])).toEqual([
      [5891, "13:00"],
      [5999, "13:30"],
    ]);
  });

  it("creates a thread when none is given, titled the way the backend titles it when its title model fails", async () => {
    const reply = rawChatResponse.parse((await send({ message: "What are some easy electives for a CS student this winter?" })).body);
    expect(reply.thread_id).toBe(9322);
    const [newest] = rawThreadSummary.array().parse((await callApi("/api/chat/threads")).body);
    expect(newest).toMatchObject({ id: 9322, title: "What are some easy electives for a CS student this...", message_count: 2 });
  });

  it("locks the thread with the fifteenth message, then refuses it with thread_locked", async () => {
    const db = demoBackend.db();
    for (let turn = 0; turn < 11; turn += 1) {
      db.account.messages.push({ id: 90_000 + turn, threadId: 9301, role: "user", content: "filler", toolCalls: [], createdAt: 1, status: "ok" });
    }
    const last = rawChatResponse.parse((await send({ message: "One more question", thread_id: 9301 })).body);
    expect(last).toMatchObject({ is_locked: true, messages_remaining: 0 });
    const refused = await send({ message: "And another", thread_id: 9301 });
    expect([refused.status, refused.body]).toEqual([429, errorResponses["429-thread-locked"].body]);
  });

  it("answers thread_message_limit for an unlocked thread that is already full", async () => {
    const db = demoBackend.db();
    for (let turn = 0; turn < 12; turn += 1) {
      db.account.messages.push({ id: 90_000 + turn, threadId: 9301, role: "user", content: "filler", toolCalls: [], createdAt: 1, status: "ok" });
    }
    const refused = await send({ message: "Hello", thread_id: 9301 });
    expect([refused.status, refused.body]).toEqual([429, errorResponses["429-thread-message-limit"].body]);
  });

  // chat.py looks the thread up without its type, checks it against `check_thread_message_limit`
  // for the thread's own type (20 for Schedule AI), and then locks it at its own limit of 15.
  it("takes a Schedule AI thread too: checked against Schedule AI's 20, then locked at chat's 15", async () => {
    const db = demoBackend.db();
    while (db.userMessageCount(9310) < 16) addMessage(db, 9310, "user", "filler");
    expect(db.thread(9310)).toMatchObject({ type: "schedule_ai", isLocked: false });
    const reply = rawChatResponse.parse((await send({ message: "Which CS 341 sections are left?", thread_id: 9310 })).body);
    expect(reply).toMatchObject({ thread_id: 9310, is_locked: true, messages_remaining: 0 });
  });

  it("answers for the student's saved term, not the server default", async () => {
    await callApi("/api/terms/select", { method: "POST", body: { term_code: "1275" } });
    const reply = rawChatResponse.parse((await send({ message: "Which CS 135 sections are there?", thread_id: 9301 })).body);
    expect(reply.ai_response).toContain("### CS 135 — Designing Functional Programs (Spring 2027)");
    expect(reply.tool_calls[0]?.snippet).toMatch(/^CS 135 \(1275\) — 4 sections/);
  });

  it("answers 404 for an unknown thread and the 422 array for a missing message", async () => {
    const missing = await send({ message: "Hi", thread_id: 1 });
    expect([missing.status, missing.body]).toEqual([404, errorResponses["404-thread"].body]);
    const invalid = await send({ thread_id: 9301 });
    expect([invalid.status, invalid.body]).toEqual([422, errorResponses["422-validation"].body]);
  });
});

describe("POST /api/chat/upload", () => {
  const upload = (name: string, bytes: number) => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(bytes)], name));
    return callApi("/api/chat/upload", { method: "POST", body: form });
  };

  it("wraps a PDF in the backend's note and returns an image as a data URL", async () => {
    const pdf = rawUpload.parse((await upload("degree-audit.pdf", 10)).body);
    expect(pdf).toMatchObject({ filename: "degree-audit.pdf", file_type: "pdf" });
    expect(pdf.context).toMatch(/^\[System Note: The following is extracted text from the user's uploaded PDF "degree-audit.pdf"\./);
    expect(pdf.file_id).toMatch(/^[0-9a-f]{12}_pdf$/);
    const image = rawUpload.parse((await upload("timetable.JPG", 3)).body);
    expect(image).toMatchObject({ file_type: "image", context: "data:image/jpeg;base64,AAAA" });
  });

  it("refuses other types with 400, files over 10 MB with 413, and no file with 422", async () => {
    const docx = await upload("notes.docx", 1);
    expect([docx.status, docx.body]).toEqual([400, errorResponses["400-upload-unsupported-type"].body]);
    const large = await upload("scan.png", 13_002_342);
    expect([large.status, large.body]).toEqual([413, errorResponses["413-upload-too-large"].body]);
    const none = await callApi("/api/chat/upload", { method: "POST", body: new FormData() });
    expect(none.status).toBe(422);
    expect(rawValidationError.parse(none.body).detail[0]).toMatchObject({ type: "missing", loc: ["body", "file"] });
  });
});

describe("AI limits", () => {
  it("answers the spending cap, as an object detail, before anything else", async () => {
    demoBackend.db().account.usage.spendUsd = 5.0012;
    const refused = await send({ message: "Hi", thread_id: 9301 });
    expect([refused.status, refused.body]).toEqual([429, errorResponses["429-ai-spending-limit"].body]);
    expect(rawObjectError.parse(refused.body).detail.error).toBe("ai_spending_limit");
  });
});
