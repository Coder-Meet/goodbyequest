import type { Catalog } from "./catalog";
import { rawAiMessages, rawAiThreadSummary, rawProfile, rawSchedule, rawThreadDetail, rawThreadSummary, rawUsage, rawWatchlistItem } from "./contract";
import type { AccountState, IdKind, MessageRow, ScheduleRow, ThreadRow, UsageTotals, UserRow, WatchRow } from "./db";
import { DEMO_USER, demoUserFor } from "./demoSession";
import chatThreadsJson from "./fixtures/authed/chat-threads.json";
import thread9254Json from "./fixtures/authed/chat-thread-9254-breadth-electives.json";
import thread9288Json from "./fixtures/authed/chat-thread-9288-cs341-sections-with-proposal.json";
import thread9301Json from "./fixtures/authed/chat-thread-9301-cs479-prereqs.json";
import usageJson from "./fixtures/authed/chat-usage.json";
import profileJson from "./fixtures/authed/profile.json";
import aiThreadsJson from "./fixtures/authed/schedule-ai-threads.json";
import aiMessagesJson from "./fixtures/authed/schedule-ai-thread-9310-messages.json";
import schedulesJson from "./fixtures/authed/schedules.json";
import watchlistJson from "./fixtures/authed/watchlist.json";
import { LIMITS } from "./handlers/limits";
import { type Micros, parsePyStr } from "./python";
import type { ScenarioProfile } from "./scenarios";
import { snapshotSection } from "./schedules";

/**
 * The student's own data for each kind of account. The returning student is the hand-written
 * `fixtures/authed/` set (two schedules, four watched sections, three chats and one Schedule AI
 * conversation); their section details are taken from the scenario's catalogue, so in the
 * `sparse` catalogue they reproduce those fixtures exactly.
 */

const profile = rawProfile.parse(profileJson);
const fixtureSchedules = rawSchedule.array().parse(schedulesJson);
const fixtureWatchlist = rawWatchlistItem.array().parse(watchlistJson);
const fixtureThreads = rawThreadSummary.array().parse(chatThreadsJson);
const fixtureThreadDetails = [thread9254Json, thread9288Json, thread9301Json].map((json) => rawThreadDetail.parse(json));
const fixtureAiThreads = rawAiThreadSummary.array().parse(aiThreadsJson);
const fixtureAiMessages = rawAiMessages.parse(aiMessagesJson);
const fixtureUsage = rawUsage.parse(usageJson);

/** Ids continue where the fixtures stop, so a created row gets the id the create fixtures show. */
const NEXT_IDS: Record<IdKind, number> = {
  schedule: 421,
  scheduleCourse: 5350,
  watch: 234,
  thread: 9322,
  message: 48404,
};

/**
 * When the fixtures do not say: the schedules and watches were made in the week before the capture.
 * Plan A is the newer schedule, so the demo opens on it, as the prototypes do (the backend lists a
 * term's schedules newest first, and the app opens the first).
 */
const SCHEDULE_CREATED: Readonly<Record<number, string>> = {
  412: "2026-11-15 09:41:37.120044+00:00",
  418: "2026-11-10 18:04:12.551870+00:00",
};
const FIRST_WATCH_CREATED = parsePyStr("2026-11-11 12:00:00.000000+00:00");
const HOUR: Micros = 3_600_000_000;

function user(account: ScenarioProfile["account"]): UserRow {
  // The identity is the demo session's, so the profile and the signed-in user agree.
  return {
    id: profile.user_id,
    clerkId: DEMO_USER.id,
    email: DEMO_USER.email,
    name: DEMO_USER.name,
    program: account === "new" ? null : profile.program,
    year: account === "new" ? null : profile.year,
    subscriptionTier: profile.subscription_tier,
    selectedTerm: account === "new" ? null : profile.selected_term,
  };
}

function schedules(catalog: Catalog): ScheduleRow[] {
  return fixtureSchedules.map((schedule) => {
    const term = schedule.term ?? catalog.defaultTerm;
    const created = SCHEDULE_CREATED[schedule.id];
    if (created === undefined) throw new Error(`No creation time for seeded schedule ${schedule.id}.`);
    return {
      id: schedule.id,
      name: schedule.name,
      term: schedule.term,
      createdAt: parsePyStr(created),
      courses: schedule.courses.map((row) => {
        const section = catalog.offerings.get(term)?.get(row.course_id)?.sections.find((candidate) => candidate.id === row.section_id);
        if (section === undefined) throw new Error(`Seeded schedule row ${row.schedule_course_id} names an unknown section ${row.section_id}.`);
        // A five-character time means the row came in through apply-changes.
        const addedBy = row.start_time !== null && row.start_time.length === 5 ? "applyChanges" : "addCourse";
        return snapshotSection(row.schedule_course_id, section, addedBy);
      }),
    };
  });
}

function watchlist(catalog: Catalog): WatchRow[] {
  // The fixture is newest first; creation times count back from the oldest.
  const oldestFirst = [...fixtureWatchlist].reverse();
  return oldestFirst
    .map((item, index) => ({
      id: item.id,
      sectionId: item.section_id,
      courseId: item.course_id,
      term: catalog.defaultTerm,
      notifyEnabled: item.notify_enabled,
      lastNotifiedAt: item.last_notified_at === null ? null : parsePyStr(item.last_notified_at),
      createdAt: FIRST_WATCH_CREATED + index * 24 * HOUR,
    }))
    .reverse();
}

function threads(): ThreadRow[] {
  const chats = fixtureThreads.map((thread) => {
    const createdAt = parsePyStr(thread.created_at);
    return { id: thread.id, type: "chat" as const, title: thread.title, scheduleId: null, isLocked: thread.is_locked, createdAt, updatedAt: createdAt };
  });
  const scheduleAi = fixtureAiThreads.map((thread) => {
    const createdAt = parsePyStr(thread.created_at);
    return { id: thread.id, type: "schedule_ai" as const, title: thread.title, scheduleId: thread.schedule_id, isLocked: thread.is_locked, createdAt, updatedAt: createdAt };
  });
  return [...chats, ...scheduleAi];
}

function messages(): MessageRow[] {
  const chat = fixtureThreadDetails.flatMap((thread) =>
    thread.messages.map((message) => ({
      id: message.id,
      threadId: thread.id,
      role: message.role,
      content: message.content,
      toolCalls: message.tool_calls,
      createdAt: parsePyStr(message.created_at),
      status: message.status,
    })),
  );
  const scheduleAi = fixtureAiMessages.messages.map((message) => ({
    id: message.id,
    threadId: fixtureAiMessages.thread_id,
    role: message.role,
    content: message.content,
    toolCalls: [],
    createdAt: parsePyStr(message.created_at),
    status: message.status,
  }));
  return [...chat, ...scheduleAi];
}

const NO_USAGE: UsageTotals = { spendUsd: 0, inputTokens: 0, outputTokens: 0, queries: 0 };

function returningAccount(catalog: Catalog): AccountState {
  return {
    user: user("returning"),
    schedules: schedules(catalog),
    watchlist: watchlist(catalog),
    threads: threads(),
    messages: messages(),
    usage: {
      spendUsd: fixtureUsage.total_spend_usd,
      inputTokens: fixtureUsage.total_input_tokens,
      outputTokens: fixtureUsage.total_output_tokens,
      queries: fixtureUsage.total_queries,
    },
  };
}

const FILLER_TOPICS = [
  "Easy science breadth courses",
  "Is STAT 230 harder than STAT 220?",
  "Co-op sequence for CS",
  "Which MATH 135 section has space?",
  "Electives that pair with CS 341",
  "Online courses this term",
  "Prerequisites for CS 479",
  "Light term ideas",
  "Comparing ECON 101 sections",
] as const;

/** A spend just under the $5.00 cap: the next AI reply crosses it. */
const SPEND_AT_LIMIT = 4.9999;

/**
 * The returning student pushed to every AI limit: 30 threads of each kind (the fixture threads
 * plus generated ones), one locked thread of each kind, one chat thread with a single message left
 * and the spend just under the cap. Generated threads are older than the fixture ones.
 */
function accountAtLimits(catalog: Catalog, nextIds: Record<IdKind, number>): AccountState {
  const account = returningAccount(catalog);
  const oldest = Math.min(...account.threads.map((thread) => thread.createdAt));
  let generated = 0;

  const addThread = (type: ThreadRow["type"], scheduleId: number | null, title: string, userMessages: number, locked: boolean) => {
    generated += 1;
    const createdAt = oldest - generated * 6 * HOUR;
    const id = nextIds.thread++;
    account.threads.push({ id, type, title, scheduleId, isLocked: locked, createdAt, updatedAt: createdAt });
    for (let turn = 0; turn < userMessages; turn += 1) {
      const asked = createdAt + turn * 120_000_000;
      account.messages.push(
        { id: nextIds.message++, threadId: id, role: "user", content: `${title} (question ${turn + 1})`, toolCalls: [], createdAt: asked, status: "ok" },
        { id: nextIds.message++, threadId: id, role: "assistant", content: `Here is what I found about ${title.toLowerCase()}.`, toolCalls: [], createdAt: asked + 9_000_000, status: "ok" },
      );
    }
  };

  addThread("chat", null, "Comparing CS 341 sections", LIMITS.chatMessagesPerThread, true);
  addThread("chat", null, "Planning my 3A term", LIMITS.chatMessagesPerThread - 1, false);
  for (let index = 0; account.threads.filter((thread) => thread.type === "chat").length < LIMITS.chatThreads; index += 1) {
    addThread("chat", null, FILLER_TOPICS[index % FILLER_TOPICS.length] ?? "Course question", 1, false);
  }
  addThread("schedule_ai", 412, "Schedule AI — Plan A", LIMITS.scheduleAiMessagesPerThread, true);
  for (let index = 0; account.threads.filter((thread) => thread.type === "schedule_ai").length < LIMITS.scheduleAiThreads; index += 1) {
    const scheduleId = index % 2 === 0 ? 412 : 418;
    addThread("schedule_ai", scheduleId, `Schedule AI — ${scheduleId === 412 ? "Plan A" : "Backup (mostly online)"}`, 1, false);
  }

  const userMessages = account.messages.filter((message) => message.role === "user").length;
  account.usage = { ...account.usage, spendUsd: SPEND_AT_LIMIT, queries: userMessages, inputTokens: userMessages * 6_000, outputTokens: userMessages * 450 };
  return account;
}

interface SeededAccount {
  account: AccountState;
  nextIds: Record<IdKind, number>;
}

/** Another student's account (the two-accounts journey, G-15): nothing saved yet, under their own address. */
export function seedNewAccount(email: string): SeededAccount {
  const identity = demoUserFor(email);
  return {
    account: {
      user: { ...user("new"), clerkId: identity.id, email: identity.email, name: identity.name },
      schedules: [],
      watchlist: [],
      threads: [],
      messages: [],
      usage: { ...NO_USAGE },
    },
    nextIds: { ...NEXT_IDS },
  };
}

export function seedAccount(scenario: ScenarioProfile, catalog: Catalog): SeededAccount {
  const nextIds = { ...NEXT_IDS };
  switch (scenario.account) {
    case "returning":
      return { account: returningAccount(catalog), nextIds };
    case "new":
      return { account: { user: user("new"), schedules: [], watchlist: [], threads: [], messages: [], usage: { ...NO_USAGE } }, nextIds };
    case "atLimits":
      return { account: accountAtLimits(catalog, nextIds), nextIds };
  }
}
