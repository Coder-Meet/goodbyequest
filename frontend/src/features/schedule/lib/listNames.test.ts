import { describe, expect, it } from "vitest";
import { countWord, listNames } from "./listNames";

describe("listNames", () => {
  it("joins names the way a sentence does", () => {
    expect([listNames([]), listNames(["LEC 001"]), listNames(["LEC 001", "LEC 003"]), listNames(["A", "B", "C"])]).toEqual([
      "",
      "LEC 001",
      "LEC 001 and LEC 003",
      "A, B and C",
    ]);
  });

  it("spells small counts and prints larger ones as figures", () => {
    expect([countWord(2), countWord(9), countWord(10)]).toEqual(["two", "nine", "10"]);
  });
});
