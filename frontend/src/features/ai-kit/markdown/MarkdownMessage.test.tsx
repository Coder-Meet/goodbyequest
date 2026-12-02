import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownMessage } from "./MarkdownMessage";
import { columnKindOf } from "./rehypeAiParts";

const draw = (text: string, size?: "default" | "compact") => render(<MarkdownMessage text={text} size={size} />);

describe("MarkdownMessage (CH-38, CH-39)", () => {
  it("renders headings, bold, lists and links; links open a new tab without an opener", () => {
    draw("# CS 341\n\nAll **four** lectures:\n\n- LEC 001\n- LEC 002\n\n1. First\n2. Second\n\n[UW Flow](https://uwflow.com/course/cs341)");
    expect(screen.getByRole("heading", { level: 3, name: "CS 341" })).toHaveClass("text-title-3");
    expect(screen.getByText("four").tagName).toBe("STRONG");
    expect(screen.getAllByRole("list")).toHaveLength(2);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    const link = screen.getByRole("link", { name: "UW Flow (opens in a new tab)" });
    expect(link).toHaveAttribute("href", "https://uwflow.com/course/cs341");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("styles h1 to h6, quotes, rules and fenced code, and keeps code blocks verbatim (CH-39)", () => {
    const { container } = draw("#### Prerequisites\n\n> Not posted yet.\n\n---\n\n```\nCS 240 and 13:00\n```\n\nUse `pip install` here.");
    expect(screen.getByRole("heading", { level: 5, name: "Prerequisites" })).toHaveClass("font-semibold");
    expect(container.querySelector("blockquote")).toHaveClass("border-l-2");
    expect(container.querySelector("hr")).not.toBeNull();
    const block = container.querySelector("pre");
    expect(block).toHaveClass("overflow-x-auto", "border-l-2");
    expect(block).toHaveTextContent("CS 240 and 13:00");
    expect(block?.querySelector(".cx")).toBeNull();
    expect(screen.getByText("pip install").tagName).toBe("CODE");
    expect(screen.getByText("pip install")).toHaveClass("font-mono");
  });

  it("puts a GitHub table in a labelled region that scrolls sideways inside the reply (CH-38)", () => {
    draw("| Course | Easy |\n| --- | --- |\n| CS 341 | 2.6 |");
    const region = screen.getByRole("region", { name: "Table: Course, Easy" });
    expect(region).toHaveClass("overflow-x-auto");
    expect(region).toHaveAttribute("tabindex", "0");
    expect(within(region).getByRole("columnheader", { name: "Course" })).toHaveClass("type-label");
    expect(within(region).getByRole("cell", { name: "2.6" })).toBeInTheDocument();
  });

  it("prints a table of sections with section tags and seat meters", () => {
    draw("| Section | Class | Days and time | Seats |\n| --- | --- | --- | --- |\n| LEC 001 | 6073 | Mon Wed 10:00-11:20 | 68/68 |");
    const region = screen.getByRole("region");
    expect(within(region).getByText("LEC 001")).toHaveAttribute("data-kind", "LEC");
    expect(within(region).getByText("6073")).toHaveClass("font-mono");
    expect(within(region).getByText("68 of 68 seats taken")).toBeInTheDocument();
    expect(within(region).getByText("10:00-11:20")).toHaveClass("cx");
  });

  it("never renders raw HTML", () => {
    const { container } = draw('Hello <b>there</b>\n\n<script>alert("x")</script>\n\n<img src="x" onerror="alert(1)">');
    expect(container.querySelector("b, script, img")).toBeNull();
    expect(container).toHaveTextContent("Hello there");
  });

  it("drops script links and shows an image’s alt text instead of loading it", () => {
    const { container } = draw("[click](javascript:alert(1)) ![A timetable](https://example.com/t.png)");
    expect(screen.getByText("click").closest("a")?.getAttribute("href") ?? "").not.toMatch(/javascript/i);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("A timetable")).toBeInTheDocument();
  });

  it("sets course codes, sections, times and class numbers in mono inside prose", () => {
    draw("Swap CS 341 LEC 001 for LEC 003, Tue Thu 13:00–14:20 (class 5891).");
    for (const code of ["CS 341 LEC 001", "LEC 003", "13:00–14:20", "5891"]) expect(screen.getByText(code)).toHaveClass("cx");
  });

  it("hides machine blocks and renders nothing when only they were left (CH-40)", () => {
    const { container, rerender } = draw('I picked TUT 102.\n\n```json\n{"schedule_changes": [{"action": "swap"}]}\n```\n<<ACTION: apply>>');
    expect(container).toHaveTextContent("I picked TUT 102.");
    expect(container).not.toHaveTextContent("schedule_changes");
    expect(container).not.toHaveTextContent("ACTION");
    rerender(<MarkdownMessage text={'json\n{"schedule_changes": []}'} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws the Schedule AI panel’s compact size", () => {
    const { container } = draw("## Plan A\n\nText", "compact");
    expect(container.firstElementChild).toHaveClass("text-ui");
    expect(screen.getByRole("heading", { name: "Plan A" })).toHaveClass("text-ui");
  });
});

describe("columnKindOf", () => {
  it.each([
    ["Section", "section"],
    ["sec.", "section"],
    ["Class", "classNumber"],
    ["Class number", "classNumber"],
    ["Seats", "seats"],
    ["Enrolled / capacity", "seats"],
    ["Days and time", "text"],
  ] as const)("reads %j as %s", (heading, kind) => {
    expect(columnKindOf(heading)).toBe(kind);
  });
});
