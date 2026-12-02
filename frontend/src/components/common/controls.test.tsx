import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/lib/theme";
import { Checkbox } from "./Checkbox";
import { PillGroup, SegmentedControl, TogglePill } from "./Choices";
import { DisabledReason } from "./DisabledReason";
import { Field } from "./Field";
import { SearchInput } from "./SearchInput";
import { ShowMore } from "./ShowMore";
import { ThemePicker } from "./ThemePicker";

const LEVELS = [
  { value: "any", label: "Any" },
  { value: "300", label: "300+" },
  { value: "400", label: "400+" },
] as const;

function Levels() {
  const [level, setLevel] = useState<(typeof LEVELS)[number]["value"]>("any");
  return <PillGroup label="Level" options={LEVELS} value={level} onChange={setLevel} />;
}

describe("PillGroup", () => {
  it("is a radio group named by its label, with the chosen word checked", async () => {
    const user = userEvent.setup();
    render(<Levels />);
    const group = screen.getByRole("radiogroup", { name: "Level" });
    expect(screen.getByRole("radio", { name: "Any" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "400+" }));
    expect(screen.getByRole("radio", { name: "400+" })).toHaveAttribute("aria-checked", "true");
    expect(group.querySelectorAll('[aria-checked="true"]')).toHaveLength(1);
  });

  it("is reached with one Tab and moved through with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<Levels />);
    await user.tab();
    expect(screen.getByRole("radio", { name: "Any" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "300+" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "300+" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("radio", { name: "400+" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Home}");
    expect(screen.getByRole("radio", { name: "Any" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "300+" })).toHaveAttribute("tabindex", "-1");
  });
});

describe("SegmentedControl", () => {
  it("inverts the chosen segment in ink", async () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="View"
        value="week"
        onChange={onChange}
        options={[
          { value: "day", label: "Day" },
          { value: "week", label: "Week" },
        ]}
      />,
    );
    expect(screen.getByRole("radio", { name: "Week" })).toHaveClass("aria-checked:bg-ink");
    await userEvent.click(screen.getByRole("radio", { name: "Day" }));
    expect(onChange).toHaveBeenCalledWith("day");
  });
});

describe("TogglePill", () => {
  it("is a toggle button with aria-pressed", async () => {
    const onPressedChange = vi.fn();
    render(
      <TogglePill pressed={false} onPressedChange={onPressedChange}>
        Fit to my classes
      </TogglePill>,
    );
    const button = screen.getByRole("button", { name: "Fit to my classes" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(button);
    expect(onPressedChange).toHaveBeenCalledWith(true);
  });
});

describe("ThemePicker (G-25)", () => {
  it("writes System, Light and Dark, and switching applies the theme", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemePicker />
      </ThemeProvider>,
    );
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement).toHaveClass("dark");
    document.documentElement.className = "";
  });
});

describe("Field", () => {
  it("ties the label and hint to the control", () => {
    render(<Field label="UW email" hint="We’ll email a code to this address.">{(control) => <input {...control} />}</Field>);
    const input = screen.getByRole("textbox", { name: "UW email" });
    expect(input).toHaveAccessibleDescription("We’ll email a code to this address.");
    expect(input).not.toHaveAttribute("aria-invalid");
    // A hint is plain text: only an error is announced (spec j).
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("announces an error in place of the hint and marks the control invalid", () => {
    render(
      <Field label="UW email" hint="We’ll email a code." error="Only @uwaterloo.ca email addresses are allowed.">
        {(control) => <input {...control} />}
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: "UW email" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Only @uwaterloo.ca email addresses are allowed.");
    expect(screen.getByRole("alert")).toHaveTextContent("Only @uwaterloo.ca email addresses are allowed.");
    expect(screen.queryByText("We’ll email a code.")).not.toBeInTheDocument();
  });
});

describe("Checkbox", () => {
  it("is a real checkbox named by its label", async () => {
    render(<Checkbox label="Offered this term" />);
    const box = screen.getByRole("checkbox", { name: "Offered this term" });
    await userEvent.click(screen.getByText("Offered this term"));
    expect(box).toBeChecked();
  });
});

describe("SearchInput", () => {
  it("is a search box with its shortcut shown as a keycap", () => {
    render(<SearchInput aria-label="Search courses" shortcut="/" />);
    expect(screen.getByRole("searchbox", { name: "Search courses" })).toHaveClass("h-control-large");
    expect(screen.getByText("/").tagName).toBe("KBD");
  });
});

describe("ShowMore", () => {
  it("says how many it will show, opens and closes its list, and hides when there is nothing more", async () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(<ShowMore expanded={false} onExpandedChange={onExpandedChange} total={9} collapsedCount={2} controls="cs341-sections" />);
    const button = screen.getByRole("button", { name: "Show all 9" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", "cs341-sections");
    await userEvent.click(button);
    expect(onExpandedChange).toHaveBeenCalledWith(true);

    rerender(<ShowMore expanded onExpandedChange={onExpandedChange} total={9} collapsedCount={2} controls="cs341-sections" />);
    expect(screen.getByRole("button", { name: "Show 2" })).toHaveAttribute("aria-expanded", "true");

    rerender(<ShowMore expanded={false} onExpandedChange={onExpandedChange} total={2} collapsedCount={2} controls="cs341-sections" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("DisabledReason", () => {
  it("prints the reason beside the disabled control and describes the control with it", () => {
    render(
      <DisabledReason reason="No courses to export">
        <button type="button" disabled>
          Export (.ics)
        </button>
      </DisabledReason>,
    );
    expect(screen.getByRole("button", { name: "Export (.ics)" })).toHaveAccessibleDescription("No courses to export");
  });
});
