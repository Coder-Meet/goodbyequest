import { describe, expect, it } from "vitest";
import { blankToNull, isPlaceholderName, personName } from "./text";

describe("text helpers", () => {
  it("turns blank text into null and trims the rest", () => {
    expect(blankToNull("  ")).toBeNull();
    expect(blankToNull(null)).toBeNull();
    expect(blankToNull(" MC 4020 ")).toBe("MC 4020");
  });

  it("names nobody for TBA, Unknown and blanks", () => {
    expect(personName("TBA")).toBeNull();
    expect(personName("unknown")).toBeNull();
    expect(personName("")).toBeNull();
    expect(personName("Deven Wolff, Karen Anderson")).toBe("Deven Wolff, Karen Anderson");
    expect(isPlaceholderName(" Unknown ")).toBe(true);
    expect(isPlaceholderName("Una Known")).toBe(false);
  });
});
