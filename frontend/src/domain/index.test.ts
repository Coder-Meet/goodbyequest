import { describe, expect, it } from "vitest";
import * as domain from "./index";

describe("the domain’s public API", () => {
  it("exports exactly its documented public API", () => {
    expect(Object.keys(domain).sort()).toEqual(
      [
        "addDays",
        "canApplyProposal",
        "canWatch",
        "cleanLocation",
        "compareLocalDates",
        "courseSubject",
        "encodeCourseId",
        "formatDayPattern",
        "localDateOf",
        "localDateToDate",
        "normalizeProposal",
        "openSeats",
        "parseDayPattern",
        "parseLocalDate",
        "parseProfessorId",
        "parseServerDateTime",
        "parseTime",
        "PROPOSAL_FAILURES",
        "ratingLevel",
        "seatStatus",
        "termFromCode",
        "termLabel",
        "timeToMinutes",
        "toApiProposal",
        "toPercent",
        "toRating",
      ].sort(),
    );
  });
});
