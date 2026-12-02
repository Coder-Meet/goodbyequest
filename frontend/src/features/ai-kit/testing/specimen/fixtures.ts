import { scheduleProposalSchema } from "@/api/schemas/schedules";
import type { RawProposal, RawSchedule, RawScheduleSection, RawWatchlistItem } from "@/demo/contract";
import type { ScheduleProposal, ToolCall } from "@/domain";
import { normalizeProposal } from "@/domain/proposal";
import { buildProposal, buildSchedule, buildScheduleSection, buildWatchlistItem } from "@/test/factories";

/**
 * The specimen's data: Plan A and the CS 341 conversation the prototypes draw (design/final/chat.html,
 * schedule.html), in Winter 2027's canonical form with the class numbers, times and seats of
 * fixtures/live-2026-11-19 (sections "LEC 001", "TUT 101"; instructors not posted; rooms "UW U").
 */

export const TERM = { code: "1271", label: "Winter 2027" } as const;
/** A term whose schedules never arrive, for the loading state, and one with none. */
export const LOADING_TERM = { code: "1279", label: "Fall 2027" } as const;
export const EMPTY_TERM = { code: "1275", label: "Spring 2027" } as const;

const entry = (overrides: Partial<RawScheduleSection>) => buildScheduleSection({ professor: null, location: "UW U", ...overrides });

const PLAN_A_ENTRIES: RawScheduleSection[] = [
  entry({ schedule_course_id: 1, section_id: 5607, course_id: "CS 341", section_code: "LEC 001", day_pattern: "TTh", start_time: "10:00:00", end_time: "11:20:00", seats_current: 73, seats_capacity: 81 }),
  entry({ schedule_course_id: 2, section_id: 5997, course_id: "CS 341", section_code: "TUT 101", day_pattern: "F", start_time: "10:30:00", end_time: "11:20:00", seats_current: 69, seats_capacity: 90 }),
  entry({ schedule_course_id: 3, section_id: 8503, course_id: "CS 479", course_title: "Neural Networks", section_code: "LEC 003", day_pattern: "MW", start_time: "16:00:00", end_time: "17:20:00", seats_current: 67, seats_capacity: 67 }),
  entry({ schedule_course_id: 4, section_id: 5646, course_id: "MATH 135", course_title: "Algebra for Honours Mathematics", section_code: "LEC 001", day_pattern: "MWF", start_time: "13:30:00", end_time: "14:20:00", seats_current: 21, seats_capacity: 100 }),
  entry({ schedule_course_id: 5, section_id: 6247, course_id: "MATH 135", course_title: "Algebra for Honours Mathematics", section_code: "TUT 101", day_pattern: "M", start_time: "16:00:00", end_time: "17:20:00", seats_current: 21, seats_capacity: 100 }),
];

/** Conflict 01: CS 479 LEC 003 and MATH 135 TUT 101 meet on Mondays at 16:00. */
export const PLAN_A: RawSchedule = buildSchedule({
  id: 412,
  name: "Plan A",
  term: TERM.code,
  courses: PLAN_A_ENTRIES,
  conflicts: ["CS 479 (LEC 003) conflicts with MATH 135 (TUT 101) on Mon"],
});
export const BACKUP: RawSchedule = buildSchedule({ id: 418, name: "Backup (mostly online)", term: TERM.code, courses: [] });

function proposal(overrides: Partial<RawProposal>): ScheduleProposal {
  return normalizeProposal(scheduleProposalSchema.parse(buildProposal({ reason: null, ...overrides })));
}

/** P1: CS 341 LEC 001 → LEC 003; P2: TUT 101 → TUT 102 (the default chat card). */
export const SWAPS = [
  proposal({
    action: "swap",
    section_id: 5891,
    section_code: "LEC 003",
    day_pattern: "TTh",
    start_time: "13:00",
    end_time: "14:20",
    seats_current: 57,
    seats_capacity: 81,
    old_section_id: 5607,
    old_section_code: "LEC 001",
    old_day_pattern: "TTh",
    old_start_time: "10:00",
    old_end_time: "11:20",
    old_location: "UW U",
  }),
  proposal({
    action: "swap",
    section_id: 5998,
    section_code: "TUT 102",
    day_pattern: "F",
    start_time: "11:30",
    end_time: "12:20",
    seats_current: 67,
    seats_capacity: 90,
    old_section_id: 5997,
    old_section_code: "TUT 101",
    old_day_pattern: "F",
    old_start_time: "10:30",
    old_end_time: "11:20",
    old_location: "UW U",
  }),
];

/**
 * P1: CS 341 LEC 001 → LEC 003 again; P2: TUT 101 → TUT 104 (class 6000), which the specimen's server
 * cannot save the first time it is sent (code not_saved), so the card offers "Try P2 again" (m.5).
 */
export const RETRY_SWAPS = [
  SWAPS[0],
  proposal({
    action: "swap",
    section_id: 6000,
    section_code: "TUT 104",
    day_pattern: "F",
    start_time: "14:30",
    end_time: "15:20",
    seats_current: 68,
    seats_capacity: 90,
    old_section_id: 5997,
    old_section_code: "TUT 101",
    old_day_pattern: "F",
    old_start_time: "10:30",
    old_end_time: "11:20",
    old_location: "UW U",
  }),
].filter((item): item is ScheduleProposal => item !== undefined);

/** P1: add CS 341 LEC 003; P2: add TUT 103, which meets when MATH 135 LEC 001 does (spec m.2). */
export const ADDS = [
  proposal({ section_id: 5891, section_code: "LEC 003", day_pattern: "TTh", start_time: "13:00", end_time: "14:20", seats_current: 57, seats_capacity: 81 }),
  proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20", seats_current: 65, seats_capacity: 90 }),
];

/** Adding TUT 102 (class 5998), which the specimen's server refuses as not offered: nothing is applied. */
export const REFUSED_ADD = [
  proposal({ section_id: 5998, section_code: "TUT 102", day_pattern: "F", start_time: "11:30", end_time: "12:20", seats_current: 67, seats_capacity: 90 }),
];

/** P2 is the "replace" the advisor's tool does not allow (m.10 proposal-unsupported). */
export const WITH_UNSUPPORTED = [SWAPS[0], proposal({ action: "replace", section_id: 5997, section_code: "TUT 101" })].filter(
  (item): item is ScheduleProposal => item !== undefined,
);

/** The Schedule AI card: CS 479 LEC 003 → LEC 001, which is full (schedule.html). */
export const CS479_SWAP = [
  proposal({
    action: "swap",
    course_id: "CS 479",
    course_title: "Neural Networks",
    section_id: 6073,
    section_code: "LEC 001",
    day_pattern: "MW",
    start_time: "10:00",
    end_time: "11:20",
    seats_current: 68,
    seats_capacity: 68,
    old_section_id: 8503,
    old_section_code: "LEC 003",
    old_day_pattern: "MW",
    old_start_time: "16:00",
    old_end_time: "17:20",
    old_location: "UW U",
    reason: "The only CS 479 lecture that misses both MATH 135 TUT 101 and ECON 101 LEC 002, so it fixes conflict 01.",
  }),
];

export const CS341_ANSWER = `Plan A already has CS 341 LEC 001 and TUT 101, so I’ve proposed swaps instead of adding a second lecture:

1. Swap LEC 001 for LEC 003, Tue Thu 13:00–14:20 (class 5891)
2. Swap TUT 101 for TUT 102, Fri 11:30–12:20 (class 5998)

TUT 103 (Fri 13:30–14:20) would clash with your MATH 135 LEC 001, so I picked TUT 102, which is clear of everything in Plan A. Review the card below; nothing changes until you apply it.

\`\`\`json
{"schedule_changes": [{"action": "swap", "section_id": 5891}]}
\`\`\``;

export const CS479_TABLE = `CS 479 is full for Winter 2027:

| Section | Class | Days and time | Seats |
| --- | --- | --- | --- |
| LEC 001 | 6073 | Mon Wed 10:00–11:20 | 68/68 |
| LEC 002 | 6237 | Mon Wed 14:30–15:50 | 68/68 |
| LEC 003 | 8503 | Mon Wed 16:00–17:20 | 67/67 |

Every lecture is full. Add one to your **watchlist** and turn on an alert to get an email when a seat opens.

> Keep in mind that the Winter 2027 instructor has **not been posted yet**.

#### How seats are counted

Seats come from UW Open Data and are at most about 2 minutes old. \`live_api_lookup\` asked UW just now.`;

export const SCHEDULE_AI_ANSWER = `Your CS 479 LEC 003 (Mon Wed 16:00–17:20) overlaps MATH 135 TUT 101 (Mon 16:00–17:20) every Monday.

Both MATH 135 tutorials meet then, so moving the tutorial won’t help. LEC 001 (Mon Wed 10:00–11:20) is the only CS 479 lecture that misses both MATH 135 TUT 101 and ECON 101 LEC 002.

It is full too (68/68), so apply it and watch it, or keep LEC 003 and drop the tutorial clash another way.`;

export const CHAT_TOOLS: ToolCall[] = [
  { name: "sql_quest_sections_for_course", snippet: null },
  { name: "propose_schedule_changes", snippet: null },
  { name: "sql_quest_sections_for_course", snippet: null },
];

export const TABLE_TOOLS: ToolCall[] = [{ name: "live_api_lookup", snippet: null }];

/**
 * The student's Winter 2027 watchlist, four of five slots (watchlist.html): BET 210 LEC 081 with its
 * alert on, CS 479 LEC 003 emailed on 12 Nov, CS 341 LEC 001 with the alert off, MATH 135 LEC 081.
 */
const ONLINE = { day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" } as const;

export const WATCHLIST: RawWatchlistItem[] = [
  buildWatchlistItem({ ...ONLINE, id: 233, section_id: 4904, course_id: "BET 210", section_code: "LEC 081", seats_current: 250, seats_capacity: 250, status: "full", notify_enabled: true }),
  buildWatchlistItem({
    id: 232,
    section_id: 8503,
    course_id: "CS 479",
    section_code: "LEC 003",
    day_pattern: "MW",
    start_time: "16:00:00",
    end_time: "17:20:00",
    seats_current: 67,
    seats_capacity: 67,
    status: "full",
    notify_enabled: false,
    last_notified_at: "2026-11-12 14:05:00",
  }),
  buildWatchlistItem({ id: 228, section_id: 5607, course_id: "CS 341", section_code: "LEC 001", seats_current: 73, seats_capacity: 81, status: "available", notify_enabled: false }),
  buildWatchlistItem({ ...ONLINE, id: 231, section_id: 6096, course_id: "MATH 135", section_code: "LEC 081", seats_current: 3, seats_capacity: 120, status: "available", notify_enabled: true }),
];
