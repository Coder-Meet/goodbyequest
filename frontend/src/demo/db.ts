import { type Catalog, type CourseRow, getCatalog, type Offering } from "./catalog";
import type { RawSection, RawToolCall, RawTurnStatus } from "./contract";
import { type Micros, microsOf } from "./python";
import type { ScenarioProfile } from "./scenarios";
import { seedAccount, seedNewAccount } from "./seed";

/** The demo student's row in `app_users`. */
export interface UserRow {
  id: number;
  clerkId: string;
  email: string;
  name: string | null;
  program: string | null;
  year: number | null;
  subscriptionTier: string;
  /** Null until the student picks a term. Not checked against the active terms (the backend does not either). */
  selectedTerm: string | null;
}

/**
 * A section on a schedule (`user_schedule_courses`). The section's details are a snapshot taken
 * when it was added and never refreshed (mismatch C6), in the format the adding endpoint wrote.
 */
export interface ScheduleCourseRow {
  id: number;
  sectionId: number;
  courseId: string;
  sectionCode: string | null;
  professor: string | null;
  dayPattern: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  seatsCurrent: number;
  seatsCapacity: number;
}

export interface ScheduleRow {
  id: number;
  name: string;
  term: string | null;
  createdAt: Micros;
  courses: ScheduleCourseRow[];
}

export interface WatchRow {
  id: number;
  sectionId: number;
  courseId: string;
  term: string;
  notifyEnabled: boolean;
  lastNotifiedAt: Micros | null;
  createdAt: Micros;
}

export type ThreadType = "chat" | "schedule_ai";

export interface ThreadRow {
  id: number;
  type: ThreadType;
  title: string | null;
  scheduleId: number | null;
  isLocked: boolean;
  createdAt: Micros;
  /** Changes only when the thread row itself changes (created, locked), not when a message is added. */
  updatedAt: Micros;
}

export interface MessageRow {
  id: number;
  threadId: number;
  role: "user" | "assistant";
  content: string;
  toolCalls: RawToolCall[];
  createdAt: Micros;
  /** How its turn ended; the question and its reply carry the same status. */
  status: RawTurnStatus;
}

/** Lifetime AI usage. Deleting a thread does not refund it. */
export interface UsageTotals {
  spendUsd: number;
  inputTokens: number;
  outputTokens: number;
  queries: number;
}

export interface AccountState {
  user: UserRow;
  schedules: ScheduleRow[];
  watchlist: WatchRow[];
  threads: ThreadRow[];
  messages: MessageRow[];
  usage: UsageTotals;
}

export type IdKind = "schedule" | "scheduleCourse" | "watch" | "thread" | "message";

/** The backend's freshness window for section data. */
const STALENESS_MS = 120_000;
/** How old a row is just after an on-demand refresh: the time the UW call and the upsert took. */
const REFRESH_AGE_MS = 300;

/**
 * Where the student's saved term outlives a page reload. Everything else is reseeded on each load,
 * but the app keeps its own copy of the term, so a forgotten one would be "changed" again (with a
 * toast) on every reload.
 */
export interface TermMemory {
  read: () => string | null;
  write: (code: string) => void;
}

interface DemoDbOptions {
  now: () => Date;
  termMemory?: TermMemory;
  /** Another account's address: its data starts empty, under that address. Without it, the demo student's. */
  email?: string;
}

/**
 * The demo backend's database: the read-only catalogue plus the signed-in student's data, which
 * every mutation changes in place until the page reloads (all but the saved term, see
 * `TermMemory`). Handlers hold the rules of each
 * endpoint; this class holds the state and the lookups several endpoints share.
 */
export class DemoDb {
  readonly catalog: Catalog;
  readonly account: AccountState;
  readonly now: () => Date;
  /** When this backend "started", for the agent's warm-up. */
  readonly startedAtMs: number;
  /** AI turns of each kind answered so far, for the scenarios whose first turn fails. */
  readonly aiTurns = { chat: 0, scheduleAi: 0 };
  private readonly nextIds: Record<IdKind, number>;
  private readonly refreshedAt = new Map<string, number>();
  private readonly termMemory: TermMemory | undefined;

  constructor(profile: ScenarioProfile, { now, termMemory, email }: DemoDbOptions) {
    this.catalog = getCatalog(profile.catalog);
    this.now = now;
    this.startedAtMs = now().getTime();
    const seeded = email === undefined ? seedAccount(profile, this.catalog) : seedNewAccount(email);
    this.account = seeded.account;
    this.nextIds = seeded.nextIds;
    this.termMemory = termMemory;
    const remembered = termMemory?.read() ?? null;
    if (remembered !== null) this.account.user.selectedTerm = remembered;
  }

  /** Both routes that set the student's term come here. */
  saveSelectedTerm(code: string): void {
    this.account.user.selectedTerm = code;
    this.termMemory?.write(code);
  }

  /** The current time, in the precision the backend stores. */
  nowMicros(): Micros {
    return microsOf(this.now());
  }

  nextId(kind: IdKind): number {
    const id = this.nextIds[kind];
    this.nextIds[kind] = id + 1;
    return id;
  }

  // Both fallbacks are Python's `or`, so an empty term ("?term=", a saved "") falls through like a missing one.

  /** The `TERM_CODE` fallback for public endpoints: the requested term, else the server default. */
  publicTerm(requested: string | null): string {
    return requested || this.catalog.defaultTerm;
  }

  /** The fallback for the student's own data: requested (or the schedule's), else their saved term, else the server default. */
  accountTerm(requested: string | null): string {
    return requested || this.account.user.selectedTerm || this.catalog.defaultTerm;
  }

  isActiveTerm(code: string): boolean {
    return this.catalog.terms.some((term) => term.isActive && term.code === code);
  }

  course(courseId: string): CourseRow | undefined {
    return this.catalog.courses.get(courseId);
  }

  offering(term: string, courseId: string): Offering | undefined {
    return this.catalog.offerings.get(term)?.get(courseId);
  }

  /** One section in one term, by class number. */
  section(term: string, courseId: string, sectionId: number): RawSection | undefined {
    return this.offering(term, courseId)?.sections.find((section) => section.id === sectionId);
  }

  /**
   * A course's sections the way the course endpoints return them: the term's rows ordered by
   * section code as text ("1, 101, 2"). A course with none in the term gets none: since 2026-11-19
   * the backend no longer answers with an older term's rows (BE-04).
   */
  sectionsFor(courseId: string, term: string): RawSection[] {
    const offering = this.offering(term, courseId);
    if (offering === undefined) return [];
    return [...offering.sections].sort((a, b) => (a.section_code ?? "").localeCompare(b.section_code ?? "", "en"));
  }

  /**
   * Age in seconds of a course's rows for a term, after the on-demand refresh the backend runs
   * when they are older than two minutes. Null when the term has no rows for the course.
   */
  dataAgeSeconds(courseId: string, term: string): number | null {
    if (this.offering(term, courseId) === undefined) return null;
    const key = `${term}|${courseId}`;
    const now = this.now().getTime();
    const last = this.refreshedAt.get(key);
    const refreshed = last === undefined || now - last > STALENESS_MS ? now - REFRESH_AGE_MS : last;
    this.refreshedAt.set(key, refreshed);
    return Math.round((now - refreshed) / 100) / 10;
  }

  thread(id: number): ThreadRow | undefined {
    return this.account.threads.find((thread) => thread.id === id);
  }

  messagesOf(threadId: number): MessageRow[] {
    return this.account.messages.filter((message) => message.threadId === threadId);
  }

  /** The thread's answered questions: only a turn that ended "ok" uses one of its messages. */
  userMessageCount(threadId: number): number {
    return this.messagesOf(threadId).filter((message) => message.role === "user" && message.status === "ok").length;
  }

  schedule(id: number): ScheduleRow | undefined {
    return this.account.schedules.find((schedule) => schedule.id === id);
  }
}
