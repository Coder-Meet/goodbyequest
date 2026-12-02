import { afterEach, describe, expect, it } from "vitest";
import { resetUserStores, setStoreUser } from "@/stores/createUserStore";
import { safeStorage } from "@/stores/storage";
import { UNSET_VIEW } from "../lib/view";
import { courseColoursStore, saveColours } from "./courseColoursStore";
import { forgetScheduleConversation, scheduleAiStore, updateDraft, updateScheduleConversation } from "./scheduleAiStore";
import { forgetSchedule, rememberActiveSchedule, saveViewSettings, scheduleUiStore } from "./scheduleUiStore";

afterEach(() => {
  setStoreUser(null);
  localStorage.clear();
});

describe("the schedule page’s memory (map 5.6)", () => {
  it("brings the old app’s last schedules and view settings to the first student after the upgrade, and to nobody else (G-17)", () => {
    localStorage.setItem("cm-schedule-ui-last-active:1271", "412");
    localStorage.setItem(
      "cm-schedule-ui:1271:412",
      JSON.stringify({ viewMode: "month", visibleDays: [1, 2, 3, 4, 5, 6], startHour: 7, endHour: 24, showProfessor: false, showLocation: true, currentDateISO: "2026-01-05" }),
    );
    setStoreUser("user_a");
    expect(scheduleUiStore.getState().lastActiveByTerm).toEqual({ "1271": 412 });
    expect(scheduleUiStore.getState().views["412"]).toMatchObject({ mode: "month", days: "monToSat", hours: { from: 7, to: 24 } });
    expect(JSON.stringify(scheduleUiStore.getState())).not.toContain("2026-01-05");
    // The old keys stay for a rollback to the old app, and a second student does not inherit them.
    expect(localStorage.getItem("cm-schedule-ui:1271:412")).toContain('"viewMode":"month"');
    setStoreUser("user_b");
    expect(scheduleUiStore.getState()).toEqual({ lastActiveByTerm: {}, views: {}, panelWidth: null });
  });

  it("keeps each student’s memory apart and clears it at sign-out", () => {
    setStoreUser("user_a");
    rememberActiveSchedule("1271", 412);
    saveViewSettings(412, (view) => ({ ...view, mode: "day" }));
    setStoreUser("user_b");
    expect(scheduleUiStore.getState().lastActiveByTerm).toEqual({});
    setStoreUser("user_a");
    expect(scheduleUiStore.getState().views["412"]?.mode).toBe("day");
    resetUserStores("user_a");
    expect(safeStorage.getJson("gq:user_a:schedule-ui").kind).toBe("missing");
  });

  it("reads a stored memory entry by entry, dropping only the bad ones (SC-50)", () => {
    safeStorage.setJson("gq:user_a:schedule-ui", {
      version: 1,
      state: { lastActiveByTerm: { "1271": 412, "1275": "nope" }, views: { "412": { mode: "agenda" }, "418": "garbage" }, panelWidth: 9000 },
    });
    setStoreUser("user_a");
    const state = scheduleUiStore.getState();
    expect(state.lastActiveByTerm).toEqual({ "1271": 412 });
    expect(state.views["412"]).toEqual(UNSET_VIEW);
    expect(state.views["418"]).toEqual(UNSET_VIEW);
    expect(state.panelWidth).toBeNull();
  });

  it("forgets a deleted schedule’s settings", () => {
    setStoreUser("user_a");
    saveViewSettings(412, (view) => ({ ...view, mode: "month" }));
    saveViewSettings(418, (view) => ({ ...view, mode: "day" }));
    forgetSchedule(412);
    expect(Object.keys(scheduleUiStore.getState().views)).toEqual(["418"]);
  });
});

describe("course colours (SC-38)", () => {
  it("keeps the old app’s colours for the first student only, and keeps them at sign-out", () => {
    localStorage.setItem("cm-course-colors", JSON.stringify({ "CS 135": 3, "MATH 137": 9 }));
    setStoreUser("user_a");
    expect(courseColoursStore.getState().colours).toEqual({ "CS 135": 3 });
    saveColours({ "CS 341": 5 });
    resetUserStores("user_a");
    setStoreUser("user_a");
    expect(courseColoursStore.getState().colours).toEqual({ "CS 135": 3, "CS 341": 5 });
    setStoreUser("user_b");
    expect(courseColoursStore.getState().colours).toEqual({});
    expect(localStorage.getItem("cm-course-colors")).toBe('{"CS 135":3,"MATH 137":9}');
  });
});

describe("Schedule AI conversations (AI-09, AI-16)", () => {
  it("keeps a thread and a draft per schedule, and changes a draft from what is stored now", () => {
    setStoreUser("user_a");
    updateScheduleConversation(412, { threadId: 9310, draft: "Add CS 135" });
    updateDraft(412, (draft) => `${draft} please`);
    expect(scheduleAiStore.getState().bySchedule).toEqual({ "412": { threadId: 9310, draft: "Add CS 135 please" } });
    expect(scheduleAiStore.getState().bySchedule["418"]).toBeUndefined();
  });

  it("drops a stored conversation that does not fit, keeping the others", () => {
    safeStorage.setJson("gq:user_a:schedule-ai", { version: 1, state: { bySchedule: { "412": { threadId: "x", draft: 4 }, "418": { threadId: 7, draft: "hi" } } } });
    setStoreUser("user_a");
    expect(scheduleAiStore.getState().bySchedule).toEqual({ "412": { threadId: null, draft: "" }, "418": { threadId: 7, draft: "hi" } });
  });

  it("forgets a deleted schedule’s conversation, leaving no entry behind", () => {
    setStoreUser("user_a");
    updateScheduleConversation(412, { threadId: 9310, draft: "Add CS 135" });
    updateScheduleConversation(418, { draft: "hi" });
    forgetScheduleConversation(412);
    expect(Object.keys(scheduleAiStore.getState().bySchedule)).toEqual(["418"]);
  });
});
