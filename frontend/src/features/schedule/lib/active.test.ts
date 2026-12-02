import { describe, expect, it } from "vitest";
import type { Schedule } from "@/domain/schedule";
import { chooseActiveSchedule, parseScheduleParam } from "./active";

const schedule = (id: number): Schedule => ({ id, name: `S${id}`, termCode: "1271", entries: [], totalCredits: 0, conflicts: [], warnings: [], commutes: [] });
const list = [schedule(418), schedule(412), schedule(400)];
const none = { requested: null, remembered: null, previous: null };

describe("chooseActiveSchedule (SC-04)", () => {
  it("prefers the address’s schedule when the term has it", () => {
    expect(chooseActiveSchedule(list, { requested: 400, remembered: 412, previous: 418 })?.id).toBe(400);
  });

  it("then the remembered one, then the one open before, then the newest", () => {
    expect(chooseActiveSchedule(list, { requested: 999, remembered: 412, previous: 418 })?.id).toBe(412);
    expect(chooseActiveSchedule(list, { requested: null, remembered: 999, previous: 400 })?.id).toBe(400);
    expect(chooseActiveSchedule(list, none)?.id).toBe(418);
  });

  it("has nothing to show for a term with no schedules", () => {
    expect(chooseActiveSchedule([], { ...none, requested: 412 })).toBeNull();
  });
});

describe("parseScheduleParam", () => {
  it("reads a positive whole number and nothing else", () => {
    expect(parseScheduleParam("412")).toBe(412);
    expect(["0", "-1", "4.2", "abc", "", "412x", "01"].map(parseScheduleParam)).toEqual([null, null, null, null, null, null, null]);
    expect(parseScheduleParam(null)).toBeNull();
  });
});
