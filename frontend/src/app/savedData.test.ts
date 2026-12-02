import { describe, expect, it, vi } from "vitest";
import { resetSavedData } from "./savedData";

describe("resetSavedData (G-19)", () => {
  it("deletes every key the app reads back, in both storages", () => {
    window.localStorage.setItem("gq:user_1:term", '{"version":1,"state":{"code":"1271"}}');
    window.localStorage.setItem("gq:device:sidebar-collapsed", "true");
    window.localStorage.setItem("gq:user_1:chat-ui", "{broken");
    window.sessionStorage.setItem("gq:return-to", "/app/courses");

    resetSavedData();

    expect(Object.keys(window.localStorage)).toEqual([]);
    expect(Object.keys(window.sessionStorage)).toEqual([]);
  });

  it("leaves the theme, the sign-in service’s keys, and every key of the old app, which a rollback needs", () => {
    const kept = {
      "gq-theme": "dark",
      theme: "dark",
      "__clerk_environment": "{}",
      "coursematch-term": '{"state":{"selectedTerm":"1271"},"version":0}',
      "coursematch-tour-seen": "true",
      "coursematch-tour-step": "2",
      "cm-course-colors": '{"CS 135":2}',
      "cm-schedule-ui:1271:412": '{"viewMode":"week"}',
      "cm-schedule-ui-last-active:1271": "412",
      "gq-legacy-imported:term": "1",
    };
    for (const [key, value] of Object.entries(kept)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("gq:user_1:tour", "{}");

    resetSavedData();

    expect(Object.fromEntries(Object.keys(window.localStorage).map((key) => [key, window.localStorage.getItem(key)]))).toEqual(kept);
  });

  it("does nothing, and does not throw, when the browser blocks storage", () => {
    const blocked = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    try {
      expect(() => resetSavedData()).not.toThrow();
    } finally {
      blocked.mockRestore();
    }
  });
});
