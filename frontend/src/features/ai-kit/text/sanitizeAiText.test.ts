import { describe, expect, it } from "vitest";
import { sanitizeAiText } from "./sanitizeAiText";

describe("sanitizeAiText (CH-40, AI-08)", () => {
  it("removes <<ACTION: …>> tags, also across lines and in any case", () => {
    expect(sanitizeAiText("Done. <<ACTION: add CS 341>> Review the card.")).toBe("Done.  Review the card.");
    expect(sanitizeAiText("Done.\n<<action:\n{\"x\": 1}\n>>")).toBe("Done.");
  });

  it("removes a ```schedule_changes``` block", () => {
    const text = "I picked TUT 102.\n\n```schedule_changes\n[{\"action\": \"swap\"}]\n```\n\nApply it below.";
    expect(sanitizeAiText(text)).toBe("I picked TUT 102.\n\nApply it below.");
  });

  it("removes a ```json``` block that holds schedule_changes", () => {
    const text = 'Here is the plan:\n```json\n{\n  "schedule_changes": [\n    {"action": "add", "section_id": 5891}\n  ]\n}\n```';
    expect(sanitizeAiText(text)).toBe("Here is the plan:");
  });

  it("removes a bare object holding schedule_changes, with nested arrays and braces in strings", () => {
    const text = 'Swap it. {"schedule_changes": [{"action": "swap", "ids": [1, 2], "note": "a } b"}], "v": 2} Thanks.';
    expect(sanitizeAiText(text)).toBe("Swap it.  Thanks.");
  });

  it("reads escaped quotes inside strings, so a brace after one does not end the object", () => {
    const text = 'Done. {"schedule_changes": [], "note": "say \\"hi } there", "path": "C:\\\\"} Kept.';
    expect(sanitizeAiText(text)).toBe("Done.  Kept.");
  });

  it("removes an object whose schedule_changes key is not the first one", () => {
    expect(sanitizeAiText('Okay {"note": "x", "schedule_changes": []}')).toBe("Okay");
  });

  it("removes an unterminated machine block at the end of the text", () => {
    expect(sanitizeAiText("Pick TUT 102.\n```schedule_changes\n[{\"action\":")).toBe("Pick TUT 102.");
  });

  it("renders nothing for text that is only the word json once the block is gone", () => {
    expect(sanitizeAiText('json\n```json\n{"schedule_changes": []}\n```')).toBe("");
    expect(sanitizeAiText("JSON")).toBe("");
  });

  it("keeps ordinary code blocks, JSON without schedule_changes, and prose with braces", () => {
    const code = "```python\nprint({'a': 1})\n```";
    const json = '```json\n{"course": "CS 341"}\n```';
    expect(sanitizeAiText(code)).toBe(code);
    expect(sanitizeAiText(json)).toBe(json);
    expect(sanitizeAiText("Sets like {1, 2} and {CS 341} stay.")).toBe("Sets like {1, 2} and {CS 341} stay.");
  });

  it("keeps an unclosed brace and everything after it", () => {
    expect(sanitizeAiText('The tool returned {"schedule_changes": [ and stopped.')).toBe(
      'The tool returned {"schedule_changes": [ and stopped.',
    );
  });

  it("collapses the blank lines a removed block leaves and trims the ends", () => {
    expect(sanitizeAiText("\n\nA\n\n\n\n<<ACTION: x>>\n\n\n\nB  \n")).toBe("A\n\nB");
  });

  it("leaves text without machine blocks unchanged", () => {
    const text = "## CS 341\n\n- Lectures **Tue Thu** 13:00–14:20\n- Tutorials Fri";
    expect(sanitizeAiText(text)).toBe(text);
  });
});
