import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ToolCall } from "@/domain/chat";
import { displayOfTool, toolSteps } from "./toolDisplay";
import { ToolStepList } from "./ToolStepList";

const call = (name: string): ToolCall => ({ name, snippet: null });

describe("toolSteps (CH-13)", () => {
  it("gives one line per distinct tool, in the order each was first used", () => {
    const steps = toolSteps([call("sql_quest_sections_for_course"), call("propose_schedule_changes"), call("sql_quest_sections_for_course")]);
    expect(steps.map((step) => step.label)).toEqual(["Listed the course’s sections", "Prepared schedule changes"]);
  });

  it("shows a tool the map does not know as 'Analyzing…', once however many there are", () => {
    expect(toolSteps([call("new_tool_a"), call("live_api_lookup"), call("new_tool_b")]).map((step) => step.label)).toEqual([
      "Analyzing…",
      "Checked live seats",
    ]);
  });

  it("merges two tools that read the same in words", () => {
    expect(toolSteps([call("get_program_details"), call("resolve_program_identifier")])).toHaveLength(1);
  });

  it("never treats an inherited property name as a tool", () => {
    expect(displayOfTool("toString").label).toBe("Analyzing…");
    expect(displayOfTool("__proto__").label).toBe("Analyzing…");
  });
});

describe("ToolStepList", () => {
  it("lists the steps with their icons under a named list (CH-41: the same for a thread reopened from the server)", () => {
    render(<ToolStepList calls={[call("professor_lookup"), call("sql_uwflow_course_reviews")]} />);
    const list = screen.getByRole("list", { name: "What the advisor looked up" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Looked up a professor", "Read UW Flow reviews"]);
    expect(items[0]?.querySelector('svg[data-icon="user"]')).not.toBeNull();
  });

  it("renders nothing when the AI used no tool", () => {
    const { container } = render(<ToolStepList calls={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
