import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { sectionsOfCourse } from "../snapshot";
import { Features } from "./Features";

const FRIDAY = 5;

function openAdvisorReply() {
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Features />
    </MemoryRouter>,
  );
  return screen.getByRole("figure", { name: "An example conversation with the advisor" });
}

const paragraphs = (element: HTMLElement) => [...element.querySelectorAll("p")].map((paragraph) => paragraph.textContent);

/** The advisor's printed reply is a claim about real data (LA-12), so it is read back against the snapshot. */
describe("the advisor’s printed reply", () => {
  const sections = sectionsOfCourse("CS 341");
  const lectures = sections.filter((section) => section.type === "LEC");
  const tutorials = sections.filter((section) => section.type === "TUT");

  it("tables every CS 341 lecture with its class, days, time and seats", () => {
    const reply = openAdvisorReply();
    const rows = within(within(reply).getByRole("table", { name: "CS 341 lecture sections" })).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([
      ["LEC 001", "5607", "Tue Thu10:00–11:20", "73/8173 of 81 seats taken"],
      ["LEC 002", "5845", "Tue Thu11:30–12:50", "69/8169 of 81 seats taken"],
      ["LEC 003", "5891", "Tue Thu13:00–14:20", "57/8157 of 81 seats taken"],
      ["LEC 004", "5945", "Tue Thu14:30–15:50", "70/8170 of 81 seats taken"],
    ]);
    expect(lectures.map((section) => section.classNumber)).toEqual([5607, 5845, 5891, 5945]);
  });

  it("says all four lectures have room, which the snapshot bears out", () => {
    expect(paragraphs(openAdvisorReply())).toContain("All four lecture sections still have room:");
    expect(lectures).toHaveLength(4);
    expect(lectures.filter((section) => section.seats.status === "full")).toEqual([]);
  });

  it("names the least full lecture and the four Friday tutorials, as the snapshot has them", () => {
    expect(paragraphs(openAdvisorReply())).toContain(
      "LEC 003 (Tue Thu 13:00–14:20) is the least full. Each lecture also needs one of the 4 Friday tutorials. Instructors and rooms have not been posted yet, so every section shows TBA.",
    );
    const byFullness = [...lectures].sort((a, b) => a.seats.enrolled / a.seats.capacity - b.seats.enrolled / b.seats.capacity);
    expect(byFullness[0]).toMatchObject({ label: "LEC 003", days: [2, 4], time: { start: "13:00", end: "14:20" } });
    expect(tutorials).toHaveLength(4);
    expect(tutorials.every((section) => section.days.length === 1 && section.days[0] === FRIDAY)).toBe(true);
  });

  it("lists the lookups it used, with the count of sections found", () => {
    const lookups = within(openAdvisorReply()).getByRole("list", { name: "What the advisor looked up" });
    expect(within(lookups).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Looked up CS 341 in the catalogue",
      "Listed Winter 2027 sections · 9 found",
    ]);
    // snapshot.test.ts holds that these are every CS 341 section in the capture.
    expect(sections).toHaveLength(9);
  });
});
