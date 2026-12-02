import { describe, expect, it } from "vitest";
import { splitAiCodes } from "./aiCodes";

const codesIn = (text: string) => splitAiCodes(text).filter((part) => part.isCode).map((part) => part.text);

describe("splitAiCodes", () => {
  it("finds course codes, with or without their section", () => {
    expect(codesIn("Plan A already has CS 341 LEC 001, ECE 457C and MATH 135.")).toEqual(["CS 341 LEC 001", "ECE 457C", "MATH 135"]);
  });

  it("finds a section on its own", () => {
    expect(codesIn("Swap LEC 001 for LEC 003 and keep TUT 101.")).toEqual(["LEC 001", "LEC 003", "TUT 101"]);
  });

  it("finds times and time ranges written with an en dash or a hyphen", () => {
    expect(codesIn("Tue Thu 13:00–14:20, Fri 11:30-12:20, or at 9:30.")).toEqual(["13:00–14:20", "11:30-12:20", "9:30"]);
  });

  it("marks only the number of a class number, not the word before it", () => {
    expect(splitAiCodes("(class 5891)")).toEqual([
      { text: "(class ", isCode: false },
      { text: "5891", isCode: true },
      { text: ")", isCode: false },
    ]);
  });

  it("finds machine names in snake case, such as a backend code", () => {
    expect(codesIn("The server refused it (term_mismatch); live_api_lookup asked UW.")).toEqual(["term_mismatch", "live_api_lookup"]);
    expect(codesIn("A well-known, up to date answer")).toEqual([]);
  });

  it("leaves ordinary words and numbers alone", () => {
    expect(codesIn("I have 2 options for 2027, and LEC is short for lecture.")).toEqual([]);
    expect(codesIn("Room 2034 in DC")).toEqual([]);
  });

  it("gives the text back unchanged when the parts are joined", () => {
    const text = "Take CS 479 LEC 003 (class 8503) on Mon Wed 16:00–17:20, not TUT 101.";
    expect(
      splitAiCodes(text)
        .map((part) => part.text)
        .join(""),
    ).toBe(text);
  });
});
