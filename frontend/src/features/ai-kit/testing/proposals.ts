import { scheduleProposalSchema, scheduleResponseSchema } from "@/api/schemas/schedules";
import type { RawProposal, RawSchedule, RawScheduleSection } from "@/demo/contract";
import type { Schedule, ScheduleProposal } from "@/domain";
import { normalizeProposal } from "@/domain/proposal";
import { normalizeSchedule } from "@/domain/schedule";
import { buildProposal, buildSchedule, buildScheduleSection } from "@/test/factories";

/**
 * Proposals and schedules as the app holds them, made from raw backend bodies through the data
 * layer's own schemas and normalisers, so the kit is tested on what the pages will give it.
 * Winter 2027's canonical form (backend 2026-11-19): "LEC 001", "TUT 101", real times.
 */

export function proposal(overrides: Partial<RawProposal> = {}): ScheduleProposal {
  return normalizeProposal(scheduleProposalSchema.parse(buildProposal({ section_code: "LEC 003", ...overrides })));
}

/** CS 341 LEC 001 → LEC 003 (classes 5607 → 5891). */
export function swapProposal(overrides: Partial<RawProposal> = {}): ScheduleProposal {
  return proposal({
    action: "swap",
    section_id: 5891,
    section_code: "LEC 003",
    old_section_id: 5607,
    old_section_code: "LEC 001",
    old_day_pattern: "TTh",
    old_start_time: "10:00",
    old_end_time: "11:20",
    old_location: "UW U",
    ...overrides,
  });
}

export function scheduleEntry(overrides: Partial<RawScheduleSection> = {}): RawScheduleSection {
  return buildScheduleSection({ section_code: "LEC 001", ...overrides });
}

export function schedule(overrides: Partial<RawSchedule> = {}): Schedule {
  return normalizeSchedule(scheduleResponseSchema.parse(buildSchedule(overrides)));
}
