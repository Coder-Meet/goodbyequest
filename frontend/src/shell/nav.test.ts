import { describe, expect, it } from "vitest";
import { isNavItemActive, navItems } from "./nav";

const activeLabels = (pathname: string) => navItems.filter((item) => isNavItemActive(item, pathname)).map((item) => item.label);

describe("navItems (SH-04)", () => {
  it("lists the five destinations in order", () => {
    expect(navItems.map((item) => [item.label, item.to])).toEqual([
      ["AI Chat", "/app/chat"],
      ["Schedule", "/app/schedule"],
      ["Courses", "/app/courses"],
      ["Watchlist", "/app/watchlist"],
      ["Settings", "/app/settings"],
    ]);
  });

  it("gives the phone tab bar its short words: Chat for AI Chat, the rest as they are (DESIGN-SPEC e)", () => {
    expect(navItems.map((item) => item.short)).toEqual(["Chat", "Schedule", "Courses", "Watchlist", "Settings"]);
  });
});

describe("isNavItemActive (SH-04, SH-05)", () => {
  it.each([
    ["/app/chat", "AI Chat"],
    ["/app/chat/9254", "AI Chat"],
    ["/app/schedule", "Schedule"],
    ["/app/courses", "Courses"],
    ["/app/courses/CS%20135", "Courses"],
    ["/app/professors/6163", "Courses"],
    ["/app/watchlist", "Watchlist"],
    ["/app/settings", "Settings"],
    ["/app/settings/", "Settings"],
    ["/APP/COURSES/CS%20135", "Courses"],
  ])("marks exactly one destination on %s: %s", (pathname, label) => {
    expect(activeLabels(pathname)).toEqual([label]);
  });

  it.each(["/app", "/app/nope", "/app/chatter", "/app/coursesx", "/", "/auth"])("marks none on %s", (pathname) => {
    expect(activeLabels(pathname)).toEqual([]);
  });
});
