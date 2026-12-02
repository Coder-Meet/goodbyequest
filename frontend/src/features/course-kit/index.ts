/**
 * The course kit (map 3.5): how a section, a seat count, a rating and a course are shown, and the
 * add-to-schedule and watch actions, for every page that shows them. Import from
 * `@/features/course-kit`; the folders inside are not part of the API.
 */

// Sections
export { SectionList, type SectionListProps } from "./section/SectionList";
export type { SectionListVariant, SectionRowPending } from "./section/SectionRow";
export { SectionTypeBadge, type SectionTypeBadgeProps } from "./section/SectionTypeBadge";
export { MeetingTime, type MeetingTimeProps } from "./section/MeetingTime";

// Ratings and courses
export { RatingBadge, type RatingBadgeProps } from "./rating/RatingBadge";
export { RatingBar, type RatingBarProps, RatingLevel } from "./rating/RatingBar";
export { CourseCodeLink, type CourseCodeLinkProps } from "./course/CourseCodeLink";
export { CourseMiniCard, type CourseMiniCardProps } from "./course/CourseMiniCard";

// Add to schedule
export type { AddStart, AddToSchedule, AddToScheduleDialogState, ScheduleChoice } from "./addToSchedule/useAddToSchedule";
export { nextScheduleName } from "./addToSchedule/messages";

// Watch
export { useWatchSection, type WatchSection } from "./watch/useWatchSection";

// The active plan
export { type ActivePlanResult, type PlanPreferences, PlanPreferencesProvider, useActivePlan } from "./plan/useActivePlan";

// Pure rules
export { type Clash, type ConflictForSection, type PlanConflict, planConflicts, sharedMeetingDays } from "./lib/clash";
export { groupSections, type SectionGroup, sortSections } from "./lib/order";
export { type ActivePlan, type CourseSlot, type SectionPlanState, toActivePlan } from "./lib/plan";
export { RATING_KINDS, RATING_LABELS, type RatingKind, type RatingReading } from "./lib/ratings";
export { sectionCode, sectionName, typeWord } from "./lib/sectionText";
export type { WatchState } from "./lib/watch";
export { type WherePart, whereAndWho } from "./lib/where";
