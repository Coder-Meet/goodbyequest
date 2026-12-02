import type { ToolCall } from "@/domain";

/**
 * What each of the advisor's tools did, in words a student reads under a reply (CH-13, spec e
 * Message: "Listed the course's sections"). The keys are the agent's own tool names
 * (`coursematch/rag/tools.py`). A tool not listed here still gets a line: "Analyzing…".
 */

export type ToolIcon = "search" | "courses" | "schedule" | "user" | "refresh" | "clock" | "month" | "info" | "check";

export interface ToolDisplay {
  label: string;
  icon: ToolIcon;
}

export const toolDisplay: Readonly<Record<string, ToolDisplay>> = {
  vector_course_search: { label: "Searched courses by topic", icon: "search" },
  search_course_reviews: { label: "Read course ratings and reviews", icon: "courses" },
  breadth_category_search: { label: "Searched breadth electives", icon: "search" },
  find_breadth_course_offered: { label: "Found breadth courses offered this term", icon: "search" },
  prerequisite_path_search: { label: "Checked prerequisites", icon: "check" },
  sql_course_lookup: { label: "Looked up the course", icon: "courses" },
  sql_uwflow_course_reviews: { label: "Read UW Flow reviews", icon: "courses" },
  sql_uwflow_prof_reviews: { label: "Read UW Flow reviews of a professor", icon: "user" },
  refresh_course_data: { label: "Refreshed the course’s data", icon: "refresh" },
  sql_schedule_search: { label: "Searched class schedules", icon: "search" },
  sql_quest_sections_for_course: { label: "Listed the course’s sections", icon: "courses" },
  sql_exam_schedule_search: { label: "Searched exam schedules", icon: "clock" },
  live_exam_api_lookup: { label: "Checked the exam schedule", icon: "clock" },
  propose_schedule_changes: { label: "Prepared schedule changes", icon: "schedule" },
  live_api_lookup: { label: "Checked live seats", icon: "refresh" },
  course_offering_pattern: { label: "Checked when the course is offered", icon: "month" },
  get_future_offerings: { label: "Checked future offerings", icon: "month" },
  professor_lookup: { label: "Looked up a professor", icon: "user" },
  get_walking_time: { label: "Worked out a walking time", icon: "clock" },
  campus_commute_check: { label: "Checked a walk between buildings", icon: "clock" },
  get_course_outline: { label: "Read the course outline", icon: "courses" },
  search_outline_policies: { label: "Searched course outline policies", icon: "search" },
  outline_tree_search: { label: "Searched the course outline", icon: "search" },
  program_tree_search: { label: "Searched program requirements", icon: "search" },
  get_program_details: { label: "Looked up a program", icon: "info" },
  resolve_program_identifier: { label: "Looked up a program", icon: "info" },
  get_program_requirements: { label: "Checked program requirements", icon: "check" },
  get_program_progress: { label: "Checked your program progress", icon: "check" },
  get_program_coop_sequences: { label: "Looked up co-op sequences", icon: "month" },
  search_academic_calendar: { label: "Searched the academic calendar", icon: "search" },
  search_regulations: { label: "Searched academic regulations", icon: "search" },
  get_regulation: { label: "Read an academic regulation", icon: "info" },
};

const UNKNOWN_TOOL: ToolDisplay = { label: "Analyzing…", icon: "info" };

/** The display of one tool, by its name. Never throws for a name the map does not know. */
export function displayOfTool(name: string): ToolDisplay {
  return Object.hasOwn(toolDisplay, name) ? (toolDisplay[name] ?? UNKNOWN_TOOL) : UNKNOWN_TOOL;
}

/**
 * One line per thing the AI did, in the order it first did it (CH-13). A tool used twice, two tools
 * that read the same in words, and any number of unknown tools each give one line.
 */
export function toolSteps(calls: readonly ToolCall[]): ToolDisplay[] {
  const seen = new Set<string>();
  const steps: ToolDisplay[] = [];
  for (const call of calls) {
    const step = displayOfTool(call.name);
    if (seen.has(step.label)) continue;
    seen.add(step.label);
    steps.push(step);
  }
  return steps;
}
