import { useMemo } from "react";
import { z } from "zod";
import { useStore } from "zustand";
import { scheduleProposalSchema } from "@/api";
import { type CourseSummary, normalizeProposal, PROPOSAL_FAILURES, type ProposalFailure, type ScheduleProposal, toApiProposal, type Weekday } from "@/domain";
import { createUserStore } from "@/stores/createUserStore";

/**
 * What the server does not keep about a message, kept per user in this browser (map 3.6, 5.5, 5.6;
 * CH-42, PC-11, PC-16, BUG-34): the course chips, the proposals and what became of them (rows
 * removed, dismissed, the schedule chosen, the applied result), and the names of attached files.
 * Keyed by message (see `overlayKeys`), the newest 300 messages, deleted at sign-out. Read back
 * through schemas: anything stored that no longer fits is dropped, never trusted (BUG-07).
 */

export const MAX_OVERLAY_ENTRIES = 300;

export interface AppliedOutcome {
  /** The proposal's index in its reply (P1 is 0). */
  row: number;
  outcome: "applied" | "failed" | "notApplicable";
  failure: ProposalFailure | null;
}

/** An applied section that now overlaps another one in the schedule. */
export interface OverlapNote {
  row: number;
  /** The class numbers of the applied section and of the one it overlaps: one conflict per pair. */
  between: [number, number];
  /** "MATH 135 LEC 001" */
  other: string;
  days: Weekday[];
  time: { start: string; end: string };
}

/** What an apply changed. Written only when at least one change went through (PC-14). */
export interface AppliedRecord {
  /** Milliseconds since the epoch. */
  at: number;
  scheduleId: number;
  scheduleName: string;
  outcomes: AppliedOutcome[];
  overlaps: OverlapNote[];
}

export interface ProposalCardRecord {
  /** Rows the student took out, by their index in the reply. */
  removed: number[];
  dismissed: boolean;
  /** The schedule the card applies to; null until one is known (PC-02, BUG-45). */
  targetScheduleId: number | null;
  applied: AppliedRecord | null;
}

export interface MessageOverlay {
  savedAt: number;
  courses: CourseSummary[];
  attachments: string[];
  proposals: ScheduleProposal[];
  card: ProposalCardRecord;
}

const EMPTY_CARD: ProposalCardRecord = { removed: [], dismissed: false, targetScheduleId: null, applied: null };

const weekdaySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]);
const timeSchema = z.object({ start: z.string(), end: z.string() });
const rating = z.number().nullable();

const courseSchema = z.object({
  id: z.string(),
  subject: z.string(),
  title: z.string().nullable(),
  credits: z.number().nullable(),
  breadth: z.string().nullable(),
  ratings: z.object({ liked: rating, easy: rating, useful: rating }),
  reviewCount: z.number(),
});

const appliedSchema = z
  .object({
    at: z.number(),
    scheduleId: z.number().int(),
    scheduleName: z.string(),
    outcomes: z.array(
      z.object({
        row: z.number().int().nonnegative(),
        outcome: z.enum(["applied", "failed", "notApplicable"]),
        failure: z.enum(PROPOSAL_FAILURES).nullable(),
      }),
    ),
    overlaps: z.array(
      z.object({
        row: z.number().int().nonnegative(),
        between: z.tuple([z.number().int(), z.number().int()]),
        other: z.string(),
        days: z.array(weekdaySchema),
        time: timeSchema,
      }),
    ),
  })
  // A record in which nothing was applied would print "Applied" over a schedule that never changed.
  .refine((record) => record.outcomes.some((outcome) => outcome.outcome === "applied"));

const cardSchema = z.object({
  removed: z.array(z.number().int().nonnegative()),
  dismissed: z.boolean(),
  targetScheduleId: z.number().int().nullable(),
  applied: appliedSchema.nullable().catch(null),
});

/** Stored proposals are in the server's shape, so the data layer's own schema checks them. */
const storedEntrySchema = z.object({
  savedAt: z.number(),
  courses: z.array(courseSchema).catch([]),
  attachments: z.array(z.string()).catch([]),
  proposals: z.array(scheduleProposalSchema).catch([]),
  card: cardSchema.catch(EMPTY_CARD),
});

type StoredEntry = z.infer<typeof storedEntrySchema>;

interface OverlayState {
  entries: Record<string, StoredEntry>;
}

const stateSchema: z.ZodType<OverlayState, z.ZodTypeDef, unknown> = z.object({
  entries: z
    .record(z.string(), storedEntrySchema.nullable().catch(null))
    .transform((entries) => Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, StoredEntry] => entry[1] !== null))),
});

export const messageOverlayStore = createUserStore<OverlayState>("message-overlays", { version: 1, schema: stateSchema, initialState: { entries: {} } });

/** Keys for the two kinds of message, so chat and Schedule AI can never collide. */
export const overlayKeys = {
  /** A chat answer, by the assistant message's id from the server. */
  chat: (messageId: number) => `chat:${messageId}`,
  /** A Schedule AI answer, by its thread and the assistant message's id. */
  scheduleAi: (threadId: number, messageId: number) => `schedule-ai:${threadId}:${messageId}`,
} as const;

function newestOnly(entries: Record<string, StoredEntry>): Record<string, StoredEntry> {
  const all = Object.entries(entries);
  if (all.length <= MAX_OVERLAY_ENTRIES) return entries;
  return Object.fromEntries(all.sort(([, a], [, b]) => b.savedAt - a.savedAt).slice(0, MAX_OVERLAY_ENTRIES));
}

function blankEntry(now: number): StoredEntry {
  return { savedAt: now, courses: [], attachments: [], proposals: [], card: EMPTY_CARD };
}

export interface MessageOverlayInput {
  courses?: readonly CourseSummary[];
  attachments?: readonly string[];
  proposals?: readonly ScheduleProposal[];
  /** The schedule the proposals were made for, when the page knows it (PC-02). */
  targetScheduleId?: number | null;
}

/** Records what a message showed. Fields left out keep what was stored. */
export function saveMessageOverlay(key: string, input: MessageOverlayInput, now: number = Date.now()): void {
  messageOverlayStore.setState((state) => {
    const previous = state.entries[key] ?? blankEntry(now);
    const next: StoredEntry = {
      savedAt: now,
      courses: input.courses === undefined ? previous.courses : [...input.courses],
      attachments: input.attachments === undefined ? previous.attachments : [...input.attachments],
      proposals: input.proposals === undefined ? previous.proposals : input.proposals.map(toApiProposal),
      card:
        input.targetScheduleId === undefined || previous.card.targetScheduleId !== null
          ? previous.card
          : { ...previous.card, targetScheduleId: input.targetScheduleId },
    };
    return { entries: newestOnly({ ...state.entries, [key]: next }) };
  });
}

/** Changes a message's proposal card state, creating the entry if the page never saved one. */
export function updateProposalCard(key: string, update: (card: ProposalCardRecord) => ProposalCardRecord, now: number = Date.now()): void {
  messageOverlayStore.setState((state) => {
    const previous = state.entries[key] ?? blankEntry(now);
    return { entries: newestOnly({ ...state.entries, [key]: { ...previous, card: update(previous.card) } }) };
  });
}

/** What was kept for a message, with its proposals as view models; null when nothing was. */
export function useMessageOverlay(key: string): MessageOverlay | null {
  const stored = useStore(messageOverlayStore, (state) => state.entries[key]);
  return useMemo(() => (stored === undefined ? null : { ...stored, proposals: stored.proposals.map(normalizeProposal) }), [stored]);
}

/** The card state alone, never null. */
export function useProposalCardRecord(key: string): ProposalCardRecord {
  return useStore(messageOverlayStore, (state) => state.entries[key]?.card ?? EMPTY_CARD);
}
