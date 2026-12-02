import type { CourseRow } from "./catalog";
import type { RawProposal, RawReferencedCourse, RawScheduleSection, RawSection, RawToolCall } from "./contract";
import type { DemoDb, ScheduleRow } from "./db";
import { clashDays, clashingPairs, type Meeting, scheduleItems } from "./schedules";

/**
 * Canned stand-ins for the RAG agent. They answer from the catalogue the way the real agent's tools
 * would (sections of the course asked about, a proposal when asked to change a schedule), so the
 * pages get realistic text, tool calls, referenced courses and proposals to render and apply.
 * They make no attempt to sound clever.
 */

interface AgentReply {
  answer: string;
  toolCalls: RawToolCall[];
  proposals: RawProposal[];
}

const COURSE_MENTION = /\b([A-Za-z]{2,6})\s?(\d{3}[A-Za-z]?)\b/g;
const CHANGE_REQUEST = /\b(add|schedule|enrol|enroll|register|swap|switch|fix)\b/i;
/** The backend caps referenced courses at 12. */
const MAX_REFERENCED = 12;

function mentionedCourses(db: DemoDb, text: string): CourseRow[] {
  const ids = [...text.matchAll(COURSE_MENTION)].map(([, subject = "", number = ""]) => `${subject.toUpperCase()} ${number.toUpperCase()}`);
  return [...new Set(ids)].flatMap((id) => db.course(id) ?? []);
}

/** `referenced_courses`: course ids found in the answer text, looked up in the catalogue. */
export function referencedCourses(db: DemoDb, answer: string): RawReferencedCourse[] {
  return mentionedCourses(db, answer)
    .slice(0, MAX_REFERENCED)
    .map((course) => ({
      course_id: course.course_id,
      title: course.title,
      credits: course.credits,
      faculty: course.faculty,
      breadth_category: course.breadth_category,
      rating_liked: course.rating_liked,
      rating_easy: course.rating_easy,
      rating_useful: course.rating_useful,
      review_count: course.review_count,
    }));
}

type Kind = "LEC" | "TUT" | "TST" | "OTHER";

/** "LEC 1" says it; a bare number follows UW's numbering (1-99 lecture, 101-199 tutorial, 201-299 test). */
function kindOf(code: string | null): Kind {
  const word = code?.split(" ")[0] ?? "";
  if (word === "LEC" || word === "TUT" || word === "TST") return word;
  const number = Number(word);
  if (!Number.isInteger(number) || word === "") return "OTHER";
  if (number < 100) return "LEC";
  return number < 200 ? "TUT" : "TST";
}

const sectionName = (code: string | null) => (code !== null && /^\d+$/.test(code) ? `section ${code}` : (code ?? "a section"));
/** "TTh 10:00–11:20", "MW, time TBA", "online" or "no set time". */
const when = (meeting: Meeting & { location: string | null }) => {
  if (meeting.day_pattern && meeting.start_time && meeting.end_time) {
    return `${meeting.day_pattern} ${meeting.start_time.slice(0, 5)}–${meeting.end_time.slice(0, 5)}`;
  }
  if (meeting.day_pattern) return `${meeting.day_pattern}, time TBA`;
  return meeting.location?.startsWith("ONLN") === true ? "online" : "no set time";
};
const fullness = (section: RawSection) => (section.seats_capacity === 0 ? 1 : section.seats_current / section.seats_capacity);
const hasSeats = (section: RawSection) => section.seats_capacity > section.seats_current;
const isScheduled = (section: RawSection) => section.day_pattern !== null && section.start_time !== null;

/** The raw `instructor` column, which the proposal carries: null where the section endpoints say "TBA" (mismatch B5). */
const rawInstructor = (professor: string | null) => (professor === "TBA" ? null : professor);
/**
 * The one place the demo follows the newer backend (`cd5161f`) rather than the contract's
 * `d3f4718`: the code's first word, only when it is a word. At `d3f4718` the value is the section's
 * `component` column ("2" for a numeric code), when the lookup works at all (BE-02); the hand-written
 * proposal fixtures say null for numeric codes, which only the newer rule gives.
 */
const componentOf = (code: string | null) => {
  const word = code?.split(" ")[0] ?? "";
  return /^[A-Za-z]+$/.test(word) ? word : null;
};

function proposalFor(db: DemoDb, section: RawSection, reason: string, replaced?: { row: RawScheduleSection; section: RawSection | undefined }): RawProposal {
  return {
    action: replaced === undefined ? "add" : "swap",
    course_id: section.course_id,
    course_title: db.course(section.course_id)?.title ?? null,
    course_credits: db.course(section.course_id)?.credits ?? null,
    section_id: section.id,
    section_code: section.section_code,
    component: componentOf(section.section_code),
    professor: rawInstructor(section.professor),
    day_pattern: section.day_pattern,
    start_time: section.start_time,
    end_time: section.end_time,
    location: section.location,
    seats_current: section.seats_current,
    seats_capacity: section.seats_capacity,
    old_section_id: replaced?.row.section_id ?? null,
    old_section_code: replaced?.row.section_code ?? null,
    old_professor: replaced === undefined ? null : rawInstructor(replaced.section?.professor ?? null),
    old_day_pattern: replaced?.section?.day_pattern ?? null,
    old_start_time: replaced?.section?.start_time ?? null,
    old_end_time: replaced?.section?.end_time ?? null,
    old_location: replaced?.section?.location ?? null,
    reason,
  };
}

/** The least full section of a kind that has a seat and clashes with nothing in `busy`. */
function pickSection(sections: readonly RawSection[], kind: Kind, busy: readonly Meeting[]): RawSection | undefined {
  const candidates = sections.filter((section) => kindOf(section.section_code) === kind && hasSeats(section));
  const free = candidates.filter((section) => busy.every((meeting) => clashDays(section, meeting).length === 0));
  // An in-person section the student can attend beats an online one; fullness breaks ties.
  return [...free].sort((a, b) => Number(isScheduled(b)) - Number(isScheduled(a)) || fullness(a) - fullness(b))[0];
}

function sectionLines(sections: readonly RawSection[]): string {
  return sections.map((section) => `  ${section.id} | ${section.section_code ?? "?"} | ${when(section)} | ${section.seats_current}/${section.seats_capacity}`).join("\n");
}

/** Proposals to add a course: its least full lecture with a seat, plus a tutorial that fits around it. */
function additionsFor(db: DemoDb, course: CourseRow, sections: readonly RawSection[], busy: readonly Meeting[]): RawProposal[] {
  const lecture = pickSection(sections, "LEC", busy);
  if (lecture === undefined) return [];
  const tutorial = pickSection(sections, "TUT", [...busy, lecture]);
  return [
    proposalFor(db, lecture, `Least full lecture of ${course.course_id} that fits your other classes.`),
    ...(tutorial === undefined ? [] : [proposalFor(db, tutorial, "Tutorial that does not overlap the lecture.")]),
  ];
}

function describeProposals(proposals: readonly RawProposal[]): string {
  return proposals
    .map((proposal, index) => {
      const verb = proposal.action === "swap" ? "Swap" : "Add";
      return `${index + 1}. **${verb} ${proposal.course_id}, ${sectionName(proposal.section_code)}** — ${when(proposal)} (class \`${proposal.section_id ?? "?"}\`)`;
    })
    .join("\n");
}

const proposalToolCall = (count: number): RawToolCall => ({
  tool_name: "propose_schedule_changes",
  status: "complete",
  snippet: `Recorded ${count} schedule change(s). The user will see them as actionable proposals.`,
});

function sectionsAnswer(course: CourseRow, sections: readonly RawSection[], termLabel: string): string {
  const rows = sections.map((section) => `| ${sectionName(section.section_code)} | \`${section.id}\` | ${when(section)} | ${section.seats_current}/${section.seats_capacity} |`);
  const open = sections.filter(hasSeats).length;
  return [
    `### ${course.course_id} — ${course.title ?? "Untitled"} (${termLabel})`,
    "",
    "| Section | Class # | When | Enrolled |",
    "|---|---|---|---|",
    ...rows,
    "",
    `${open} of ${sections.length} sections have seats left.`,
  ].join("\n");
}

/** A chat answer: sections of the first course asked about, a proposal when the student asks for a change. */
export function chatReply(db: DemoDb, message: string, term: string): AgentReply {
  const termLabel = db.catalog.terms.find((candidate) => candidate.code === term)?.label ?? term;
  const course = mentionedCourses(db, message)[0];
  if (course === undefined) {
    const picks = [...db.catalog.courses.values()]
      .filter((candidate) => candidate.review_count >= 200 && candidate.rating_liked !== null)
      .sort((a, b) => (b.rating_liked ?? 0) - (a.rating_liked ?? 0))
      .slice(0, 3);
    return {
      answer: [
        "Here are a few courses students rate highly on UW Flow:",
        "",
        ...picks.map((pick) => `- **${pick.course_id}** — ${pick.title ?? "Untitled"} (${pick.rating_liked ?? "?"}/5 liked, ${pick.review_count} reviews)`),
        "",
        "Ask me about any course code for its sections this term.",
      ].join("\n"),
      toolCalls: [{ tool_name: "sql_course_search", status: "complete", snippet: picks.map((pick) => pick.course_id).join(", ") }],
      proposals: [],
    };
  }

  const sections = db.offering(term, course.course_id)?.sections ?? [];
  if (sections.length === 0) {
    return {
      answer: `**${course.course_id}** (${course.title ?? "Untitled"}) is not offered in ${termLabel}.`,
      toolCalls: [{ tool_name: "live_api_lookup", status: "complete", snippet: `${course.course_id} (term ${term}): 0 sections` }],
      proposals: [],
    };
  }

  const lookup: RawToolCall = { tool_name: "sql_quest_sections_for_course", status: "complete", snippet: `${course.course_id} (${term}) — ${sections.length} sections\n${sectionLines(sections)}`.slice(0, 200) };
  const proposals = CHANGE_REQUEST.test(message) ? additionsFor(db, course, sections, []) : [];
  if (proposals.length > 0) {
    return {
      answer: `I've put together a change for you to review:\n\n${describeProposals(proposals)}\n\nUse **Apply changes** on the card below to add them to a schedule, or dismiss it if you want different sections.`,
      toolCalls: [lookup, proposalToolCall(proposals.length)],
      proposals,
    };
  }
  return { answer: sectionsAnswer(course, sections, termLabel), toolCalls: [lookup], proposals: [] };
}

/** A section of the same course and kind that removes the clash without causing another. */
function replacementFor(db: DemoDb, row: RawScheduleSection, others: readonly RawScheduleSection[], term: string): RawSection | undefined {
  const start = (meeting: Meeting) => Number(meeting.start_time?.slice(0, 2) ?? 0) * 60 + Number(meeting.start_time?.slice(3, 5) ?? 0);
  const candidates = (db.offering(term, row.course_id)?.sections ?? []).filter(
    (section) =>
      section.id !== row.section_id &&
      kindOf(section.section_code) === kindOf(row.section_code) &&
      isScheduled(section) &&
      hasSeats(section) &&
      others.every((other) => clashDays(section, other).length === 0),
  );
  // Closest to the original time, then the bigger section.
  return [...candidates].sort((a, b) => Math.abs(start(a) - start(row)) - Math.abs(start(b) - start(row)) || b.seats_capacity - a.seats_capacity)[0];
}

/** A Schedule AI answer: a swap that resolves the first clash, an addition when asked for a course, else a summary. */
export function scheduleAiReply(db: DemoDb, schedule: ScheduleRow, message: string, term: string): AgentReply {
  const items = scheduleItems(db, schedule);
  const clash = clashingPairs(items)[0];
  if (clash !== undefined) {
    const [first, second, days] = clash;
    for (const row of [first, second]) {
      const others = items.filter((item) => item !== row);
      const replacement = replacementFor(db, row, others, term);
      if (replacement === undefined) continue;
      const other = row === first ? second : first;
      const reason = `${sectionName(replacement.section_code)} (${when(replacement)}) does not overlap ${other.course_id} or anything else on ${schedule.name}.`;
      const proposal = proposalFor(db, replacement, reason, { row, section: db.section(term, row.course_id, row.section_id) });
      return {
        answer: `Your **${row.course_id} ${sectionName(row.section_code)}** (${when(row)}) overlaps **${other.course_id} ${sectionName(other.section_code)}** (${when(other)}) on ${days.join(", ")}.\n\nI suggest moving it:\n\n${describeProposals([proposal])}`,
        toolCalls: [proposalToolCall(1)],
        proposals: [proposal],
      };
    }
    return {
      answer: `**${first.course_id}** and **${second.course_id}** overlap, and no other section of either course fits around the rest of ${schedule.name}.`,
      toolCalls: [],
      proposals: [],
    };
  }

  const wanted = mentionedCourses(db, message).find((course) => !items.some((item) => item.course_id === course.course_id));
  const sections = wanted === undefined ? [] : (db.offering(term, wanted.course_id)?.sections ?? []);
  const proposals = wanted === undefined ? [] : additionsFor(db, wanted, sections, items);
  if (proposals.length > 0) {
    return {
      answer: `These sections fit around the rest of ${schedule.name}:\n\n${describeProposals(proposals)}`,
      toolCalls: [proposalToolCall(proposals.length)],
      proposals,
    };
  }
  return {
    answer: `**${schedule.name}** has ${items.length} sections and no time conflicts.${wanted === undefined ? "" : ` No section of ${wanted.course_id} fits around them this term.`}`,
    toolCalls: [],
    proposals: [],
  };
}

/** Token estimates the way usage.py makes them (four characters a token), plus the agent's own context. */
const CONTEXT_TOKENS = 1_500;
/** The backend's default rates, US dollars per token. */
const RATES = { input: 0.1 / 1_000_000, output: 0.4 / 1_000_000 } as const;

export function usageOf(message: string, answer: string): { inputTokens: number; outputTokens: number; costUsd: number } {
  const inputTokens = CONTEXT_TOKENS + Math.max(1, Math.floor(message.length / 4));
  const outputTokens = Math.max(1, Math.floor(answer.length / 4));
  return { inputTokens, outputTokens, costUsd: inputTokens * RATES.input + outputTokens * RATES.output };
}
