/**
 * Pure rules and view models (map 3.1, 5.5). The data hooks return these shapes; pages and kits
 * format them. Nothing here fetches, stores or renders.
 */

export type { TurnOutcome, UnansweredReason } from "./aiTurn";
export type { MessageRole, ChatMessage, ChatReply, ChatThread, ChatThreadSummary, ToolCall, UploadedFile } from "./chat";
export type { Course, CourseDetail, CourseRatings, CourseSummary, LiveSeats } from "./course";
export { courseSubject, encodeCourseId } from "./courseId";
export {
  addDays,
  compareLocalDates,
  type LocalDate,
  localDateOf,
  localDateToDate,
  parseLocalDate,
  parseServerDateTime,
} from "./dates";
export { formatDayPattern, parseDayPattern, type Weekday } from "./dayPattern";
export { cleanLocation, type SectionLocation } from "./location";
export { type CourseProfessor, parseProfessorId, type Professor, type ProfessorRatings, type RmpRatings } from "./professor";
export {
  canApplyProposal,
  normalizeProposal,
  toApiProposal,
  type ProposalAction,
  PROPOSAL_FAILURES,
  type ProposalFailure,
  type ProposalResult,
  type ReplacedSection,
  type ScheduleProposal,
} from "./proposal";
export { type RatingLevel, ratingLevel, toPercent, toRating } from "./ratings";
export type { CourseReview, ProfessorReview, ReviewScore } from "./reviews";
export type { Commute, Schedule, ScheduleEntry } from "./schedule";
export type {
  ScheduleAiConversation,
  ScheduleAiMessage,
  ScheduleAiReply,
  ScheduleAiThreadSummary,
} from "./scheduleAi";
export { canWatch, openSeats, type Seats, type SeatStatus, seatStatus } from "./seats";
export { type MeetingKind, type Section, type SectionType } from "./section";
export { termFromCode, type TermDetails, termLabel, type TermSeason } from "./terms";
export { parseTime, timeToMinutes } from "./time";
export type { Usage, UsedOfLimit } from "./usage";
export { type AlertState, type WatchlistItem } from "./watchlist";
