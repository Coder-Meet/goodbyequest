import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { normalizeSection } from "@/domain/section";
import { earlierCs135, live, numericCs341, section, withSeats } from "../testing/sections";
import { MeetingTime } from "./MeetingTime";
import { SeatBadge } from "./SeatBadge";
import { SectionTypeBadge, SectionTypeHead } from "./SectionTypeBadge";

describe("SectionTypeBadge (type as shape and word, BUG-20)", () => {
  it("prints the canonical code and draws the type’s corner", () => {
    const { container } = render(
      <>
        <SectionTypeBadge section={section(5607)} />
        <SectionTypeBadge section={section(5997)} />
        <SectionTypeBadge section={section(5912)} />
      </>,
    );
    expect(screen.getByText("LEC 001")).toHaveAttribute("data-kind", "LEC");
    expect(screen.getByText("TUT 101")).toHaveAttribute("data-kind", "TUT");
    expect(screen.getByText("TST 201")).toHaveAttribute("data-kind", "TST");
    expect([...container.querySelectorAll("[title]")].map((element) => element.getAttribute("title"))).toEqual(["Lecture", "Tutorial", "Test"]);
  });

  it("pads the earlier 'LEC 1' form to 'LEC 001'", () => {
    render(<SectionTypeBadge section={earlierCs135[0] ?? section(5956)} />);
    expect(screen.getByText("LEC 001")).toBeInTheDocument();
  });

  it("reads a number-only code as 'Sec 101' on a square plate and names no type", () => {
    const tutorialNumber = numericCs341.find((candidate) => candidate.classNumber === 5997) ?? section(5997);
    const { container } = render(<SectionTypeBadge section={tutorialNumber} />);
    expect(screen.getByText("Sec 101")).not.toHaveAttribute("data-kind", "TUT");
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("heads a group with the shape, the plural word and the count", () => {
    render(<SectionTypeHead type="TUT" word="Tutorials" count={4} />);
    expect(screen.getByText("Tutorials").parentElement).toHaveTextContent("Tutorials 4");
  });
});

describe("MeetingTime (CO-29, CO-30, BUG-19)", () => {
  it("writes days as words and the time with an en dash", () => {
    render(<MeetingTime section={section(5646)} />);
    expect(screen.getByText("Mon Wed Fri")).toBeInTheDocument();
    expect(screen.getByText("13:30–14:20")).toHaveClass("font-mono");
  });

  it("reads Thursday written R (the UW API’s spelling) as Thursday", () => {
    const fromUw = normalizeSection(1, { ...rawOf(5607), day_pattern: "TR" });
    render(<MeetingTime section={fromUw} />);
    expect(screen.getByText("Tue Thu")).toBeInTheDocument();
  });

  it("says 'time TBA' for days with no posted time, never 'null–null'", () => {
    const noTime = normalizeSection(1, { ...rawOf(5607), start_time: null, end_time: null });
    const { container } = render(<MeetingTime section={noTime} />);
    expect(container).toHaveTextContent("Tue Thu time TBA");
    expect(container).not.toHaveTextContent("null");
  });

  it("says 'Online' for an online section with no meeting time", () => {
    render(<MeetingTime section={section(4904)} />);
    expect(screen.getByText("Online")).toBeInTheDocument();
  });

  it("says when nothing is posted at all", () => {
    render(<MeetingTime section={{ days: [], time: null, meeting: "unscheduled" }} />);
    expect(screen.getByText("No meeting time posted")).toBeInTheDocument();
  });

  it("sets the time and its notes at the 13px data size by default, as a section row prints them", () => {
    const noTime = normalizeSection(1, { ...rawOf(5607), start_time: null, end_time: null });
    render(
      <>
        <MeetingTime section={section(5646)} />
        <MeetingTime section={noTime} />
        <MeetingTime section={{ days: [], time: null, meeting: "unscheduled" }} />
      </>,
    );
    expect(screen.getByText("13:30–14:20")).toHaveClass("font-mono", "text-data");
    expect(screen.getByText("time TBA")).toHaveClass("text-dense", "text-subtle");
    expect(screen.getByText("No meeting time posted")).toHaveClass("text-dense", "text-subtle");
  });

  it("sets the time and its notes at 12px inside a 12px line (DESIGN-SPEC .line12)", () => {
    const noTime = normalizeSection(1, { ...rawOf(5607), start_time: null, end_time: null });
    render(
      <>
        <MeetingTime section={section(5646)} size="small" />
        <MeetingTime section={noTime} size="small" />
        <MeetingTime section={{ days: [], time: null, meeting: "unscheduled" }} size="small" />
      </>,
    );
    const time = screen.getByText("13:30–14:20");
    expect(time).toHaveClass("font-mono", "tabular", "text-small");
    expect(time).not.toHaveClass("text-data");
    expect(screen.getByText("time TBA")).toHaveClass("text-small", "text-subtle");
    expect(screen.getByText("time TBA")).not.toHaveClass("text-dense");
    expect(screen.getByText("No meeting time posted")).toHaveClass("text-small", "text-subtle");
  });
});

describe("SeatBadge (CO-31, CO-32)", () => {
  it("shows the count, a meter, and the status as a mark and a word", () => {
    const { container } = render(<SeatBadge seats={section(5607).seats} />);
    expect(screen.getByText("73 of 81 seats taken")).toBeInTheDocument();
    expect(screen.getByText("Nearly full")).toBeInTheDocument();
    expect(container.querySelector('[data-tone="nearlyFull"]')).not.toBeNull();
  });

  it("gives full, nearly full and open each its own mark and word", () => {
    const { container } = render(
      <>
        <SeatBadge seats={section(6073).seats} />
        <SeatBadge seats={section(5607).seats} />
        <SeatBadge seats={section(5845).seats} />
      </>,
    );
    expect(["Full", "Nearly full", "Open"].map((word) => screen.getByText(word).textContent)).toEqual(["Full", "Nearly full", "Open"]);
    expect([...container.querySelectorAll("[data-tone]")].map((mark) => mark.getAttribute("data-tone"))).toEqual(["full", "nearlyFull", "open"]);
  });

  it("counts over-enrolment (127 of 125) as full", () => {
    render(<SeatBadge seats={(earlierCs135[0] ?? section(5956)).seats} />);
    expect(screen.getByText("Full")).toBeInTheDocument();
  });

  it("reads 0/0 as 'Seats N/A' with no status", () => {
    render(<SeatBadge seats={withSeats(section(6073), 0, 0).seats} />);
    expect(screen.getByText("Seats N/A")).toBeInTheDocument();
    expect(screen.queryByText("Full")).toBeNull();
  });

  it("prints when the numbers were read", () => {
    render(<SeatBadge seats={live.bet210[0]?.seats ?? section(4904).seats} asOf={new Date(2026, 10, 19, 15, 22)} />);
    expect(screen.getByText("15:22").closest("time")).toBeInTheDocument();
    expect(screen.getByText("15:22").parentElement).toHaveTextContent("at 15:22");
  });
});

/** The raw fields of a captured section, for variants of it. */
function rawOf(classNumber: number) {
  const base = section(classNumber);
  return {
    course_id: base.courseId,
    section_code: base.code,
    professor: base.instructor,
    day_pattern: "TTh",
    start_time: base.time?.start ?? null,
    end_time: base.time?.end ?? null,
    location: "UW U",
    seats_current: base.seats.enrolled,
    seats_capacity: base.seats.capacity,
  };
}
