import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createUserStore, setStoreUser } from "./createUserStore";
import { importLegacyTerm, importLegacyTour, markLegacyTourSeen, runLegacyMigration, writeLegacyTerm } from "./legacyMigration";
import { importLegacyCourseColors, importLegacyScheduleUi } from "./legacyScheduleMigration";

// The old keys and shapes are spelled out here on purpose: they are a contract with what is
// already in students' browsers (8247b2d: termStore.ts, chatStore.ts, Schedule.tsx, ProductTour.tsx).
const put = (key: string, value: unknown) => window.localStorage.setItem(key, JSON.stringify(value));
const raw = (key: string) => window.localStorage.getItem(key);

describe("runLegacyMigration (G-17)", () => {
  it("deletes the old shared chat blob and nothing else", () => {
    put("coursematch-chat-storage", {
      state: { chatMessages: [{ role: "user", content: "A’s question" }], chatThreadId: 12, chatDraft: "draft" },
      version: 0,
    });
    put("coursematch-term", { state: { selectedTerm: "1271" }, version: 0 });
    window.localStorage.setItem("coursematch-tour-seen", "true");

    runLegacyMigration();

    expect(raw("coursematch-chat-storage")).toBeNull();
    expect(raw("coursematch-term")).not.toBeNull();
    expect(raw("coursematch-tour-seen")).toBe("true");
  });
});

describe("importLegacyTerm (G-17)", () => {
  it("returns the stored term code from the zustand-persist shape once per browser, and leaves the key for a rollback", () => {
    put("coursematch-term", { state: { selectedTerm: "1265" }, version: 0 });
    expect(importLegacyTerm()).toBe("1265");
    expect(raw("coursematch-term")).toBe('{"state":{"selectedTerm":"1265"},"version":0}');
    expect(importLegacyTerm()).toBeNull();
  });

  it.each([
    ["a code that is not a term", { state: { selectedTerm: "Winter 2026" }, version: 0 }],
    ["a code with the wrong season digit", { state: { selectedTerm: "1262" }, version: 0 }],
    ["a number instead of a string", { state: { selectedTerm: 1261 }, version: 0 }],
    ["no state", { selectedTerm: "1261" }],
    ["a bare string", "1261"],
  ])("ignores %s, and leaves the key to the old app (G-16)", (_name, value) => {
    put("coursematch-term", value);
    expect(importLegacyTerm()).toBeNull();
    expect(raw("coursematch-term")).toBe(JSON.stringify(value));
  });

  it("ignores text that is not JSON", () => {
    window.localStorage.setItem("coursematch-term", "{broken");
    expect(importLegacyTerm()).toBeNull();
    expect(raw("coursematch-term")).toBe("{broken");
  });

  it("goes to the first user who signs in, and to nobody after that", () => {
    put("coursematch-term", { state: { selectedTerm: "1271" }, version: 0 });
    const termStore = createUserStore("legacy-term", {
      version: 1,
      schema: z.object({ code: z.string().nullable() }),
      initialState: { code: null },
      importLegacy: () => {
        const code = importLegacyTerm();
        return code === null ? undefined : { code };
      },
    });

    setStoreUser("user-a");
    expect(termStore.getState()).toEqual({ code: "1271" });
    setStoreUser("user-b");
    expect(termStore.getState()).toEqual({ code: null });
    setStoreUser("user-a");
    expect(termStore.getState()).toEqual({ code: "1271" });
  });
});

describe("writeLegacyTerm (a rollback to the old app)", () => {
  it("writes the term in the old app’s own shape, replacing what it held", () => {
    put("coursematch-term", { state: { selectedTerm: "1261" }, version: 0 });
    writeLegacyTerm("1275");
    expect(raw("coursematch-term")).toBe('{"state":{"selectedTerm":"1275"},"version":0}');
  });

  it("is never imported as an old choice by an account that signs in later", () => {
    writeLegacyTerm("1275");
    expect(importLegacyTerm()).toBeNull();
  });
});

describe("importLegacyCourseColors (G-17)", () => {
  it("returns the course-to-slot map once per browser, and leaves the key for a rollback", () => {
    put("cm-course-colors", { "CS 135": 0, "MATH 135": 7, "CS 136": 3 });
    expect(importLegacyCourseColors()).toEqual({ "CS 135": 0, "MATH 135": 7, "CS 136": 3 });
    expect(raw("cm-course-colors")).toBe('{"CS 135":0,"MATH 135":7,"CS 136":3}');
    expect(importLegacyCourseColors()).toBeNull();
  });

  it("drops invalid entries one by one (G-16)", () => {
    put("cm-course-colors", {
      "CS 135": 2,
      "CS 136": 8,
      "CS 137": -1,
      "CS 138": 1.5,
      "CS 139": "3",
      "": 1,
      [`X${"0".repeat(64)}`]: 1,
    });
    expect(importLegacyCourseColors()).toEqual({ "CS 135": 2 });
  });

  it("keeps a course id that looks like a prototype key as plain data", () => {
    window.localStorage.setItem("cm-course-colors", '{"__proto__": 4, "CS 135": 1}');
    const colours = importLegacyCourseColors();
    expect(colours).not.toBeNull();
    expect(Object.getPrototypeOf(colours)).toBe(Object.prototype);
    expect(Object.entries(colours ?? {})).toEqual([
      ["__proto__", 4],
      ["CS 135", 1],
    ]);
  });

  it.each([
    ["nothing stored", undefined],
    ["an array", [0, 1]],
    ["only invalid entries", { "CS 135": 99 }],
  ])("returns null for %s", (_name, value) => {
    if (value !== undefined) put("cm-course-colors", value);
    expect(importLegacyCourseColors()).toBeNull();
    expect(raw("cm-course-colors")).toBe(value === undefined ? null : JSON.stringify(value));
  });
});

describe("importLegacyScheduleUi (G-17)", () => {
  const oldView = {
    viewMode: "day",
    currentDateISO: "2026-01-12T14:00:00.000Z",
    visibleDays: [5, 1, 3, 1],
    startHour: 8,
    endHour: 24,
    showProfessor: false,
    showLocation: true,
    showAiChat: true,
    showAiHistory: false,
  };

  it("collects every schedule’s view settings and the last open schedule per term once per browser, and leaves the keys", () => {
    put("cm-schedule-ui:1261:412", oldView);
    put("cm-schedule-ui:1265:977", { ...oldView, viewMode: "week", visibleDays: [0, 6] });
    window.localStorage.setItem("cm-schedule-ui-last-active:1261", "412");
    window.localStorage.setItem("cm-schedule-ui-last-active:1265", "977");
    window.localStorage.setItem("unrelated", "stays");

    expect(importLegacyScheduleUi()).toEqual({
      lastActiveByTerm: { "1261": 412, "1265": 977 },
      viewsBySchedule: {
        "412": { viewMode: "day", visibleDays: [1, 3, 5], startHour: 8, endHour: 24, showProfessor: false, showLocation: true },
        "977": { viewMode: "week", visibleDays: [0, 6], startHour: 8, endHour: 24, showProfessor: false, showLocation: true },
      },
    });
    expect(Object.keys(window.localStorage).sort()).toEqual([
      "cm-schedule-ui-last-active:1261",
      "cm-schedule-ui-last-active:1265",
      "cm-schedule-ui:1261:412",
      "cm-schedule-ui:1265:977",
      "gq-legacy-imported:schedule-ui",
      "unrelated",
    ]);
    expect(importLegacyScheduleUi()).toBeNull();
  });

  it("drops currentDateISO, showAiChat and showAiHistory", () => {
    put("cm-schedule-ui:1261:1", oldView);
    const view = importLegacyScheduleUi()?.viewsBySchedule["1"];
    expect(view).not.toHaveProperty("currentDateISO");
    expect(view).not.toHaveProperty("showAiChat");
    expect(view).not.toHaveProperty("showAiHistory");
  });

  it.each([
    ["an unknown view mode", { viewMode: "year", showLocation: true }, { showLocation: true }],
    ["visible days outside Sunday to Saturday", { viewMode: "week", visibleDays: [1, 7] }, { viewMode: "week" }],
    ["no visible days", { viewMode: "week", visibleDays: [] }, { viewMode: "week" }],
    ["visible days that are not a list", { viewMode: "week", visibleDays: "1,2" }, { viewMode: "week" }],
    ["an end hour before the start hour", { viewMode: "week", startHour: 18, endHour: 9 }, { viewMode: "week" }],
    ["hours outside the day", { viewMode: "week", startHour: -1, endHour: 25 }, { viewMode: "week" }],
    ["fractional hours", { viewMode: "week", startHour: 8.5, endHour: 17 }, { viewMode: "week" }],
    ["toggles that are not booleans", { viewMode: "week", showProfessor: "yes", showLocation: 1 }, { viewMode: "week" }],
  ])("drops %s but keeps the valid fields (G-16)", (_name, oldValue, expected) => {
    put("cm-schedule-ui:1261:5", oldValue);
    expect(importLegacyScheduleUi()?.viewsBySchedule["5"]).toStrictEqual(expected);
  });

  it.each([
    ["a malformed term", "cm-schedule-ui:Winter:5"],
    ["a malformed schedule id", "cm-schedule-ui:1261:abc"],
    ["a zero schedule id", "cm-schedule-ui:1261:0"],
    ["extra segments", "cm-schedule-ui:1261:5:x"],
  ])("ignores a view key with %s, and leaves it to the old app", (_name, key) => {
    put(key, oldView);
    expect(importLegacyScheduleUi()).toBeNull();
    expect(raw(key)).toBe(JSON.stringify(oldView));
  });

  it.each([
    ["not a number", "abc"],
    ["zero", "0"],
    ["negative", "-3"],
    ["fractional", "4.5"],
  ])("ignores a last-active id that is %s", (_name, value) => {
    window.localStorage.setItem("cm-schedule-ui-last-active:1261", value);
    expect(importLegacyScheduleUi()).toBeNull();
    expect(raw("cm-schedule-ui-last-active:1261")).toBe(value);
  });

  it("ignores views with nothing valid in them, and text that is not JSON", () => {
    put("cm-schedule-ui:1261:5", { currentDateISO: "2026-01-01", showAiChat: true });
    window.localStorage.setItem("cm-schedule-ui:1261:6", "{nope");
    put("cm-schedule-ui:1261:7", ["week"]);
    expect(importLegacyScheduleUi()).toBeNull();
    expect(raw("cm-schedule-ui:1261:6")).toBe("{nope");
  });

  it("returns null when nothing was stored", () => {
    expect(importLegacyScheduleUi()).toBeNull();
  });
});

describe("importLegacyTour (G-17)", () => {
  it("reports a finished tour once per browser, and keeps the old seen flag for a rollback", () => {
    window.localStorage.setItem("coursematch-tour-seen", "true");
    expect(importLegacyTour()).toEqual({ seen: true, step: null });
    expect(raw("coursematch-tour-seen")).toBe("true");
    expect(importLegacyTour()).toBeNull();
  });

  it("reports where an unfinished tour stopped, and leaves the step key to the old app", () => {
    window.localStorage.setItem("coursematch-tour-step", "3");
    expect(importLegacyTour()).toEqual({ seen: false, step: 3 });
    expect(raw("coursematch-tour-step")).toBe("3");
  });

  it.each(["2.5", "-1", "abc", "", "123"])("ignores the step %j (G-16), and leaves it in place", (step) => {
    window.localStorage.setItem("coursematch-tour-step", step);
    expect(importLegacyTour()).toEqual({ seen: false, step: null });
    expect(raw("coursematch-tour-step")).toBe(step);
  });

  it("returns null when the old tour never ran, and spends the import all the same", () => {
    expect(importLegacyTour()).toBeNull();
    window.localStorage.setItem("coursematch-tour-seen", "true");
    expect(importLegacyTour()).toBeNull();
  });

  it("finishes the old tour as the old app did on close: the seen flag written, the resume point removed", () => {
    window.localStorage.setItem("coursematch-tour-step", "3");
    markLegacyTourSeen();
    expect(raw("coursematch-tour-seen")).toBe("true");
    expect(raw("coursematch-tour-step")).toBeNull();
  });
});
