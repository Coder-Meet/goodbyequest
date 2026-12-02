import { describe, expect, it } from "vitest";
import { codeDigits, emailProblem, normaliseEmail } from "./validation";

describe("emailProblem", () => {
  it.each([
    "x9demo@uwaterloo.ca",
    "X9Demo@UWaterloo.CA",
    "  x9demo@uwaterloo.ca  ",
    "jordan.lee@uwaterloo.ca",
    "x9demo+cs341@uwaterloo.ca",
    "j_lee-2@uwaterloo.ca",
    "a@uwaterloo.ca",
    "1@uwaterloo.ca",
    `${"a".repeat(241)}@uwaterloo.ca`,
  ])("accepts %s (AU-07)", (address) => {
    expect(emailProblem(address)).toBeNull();
  });

  it.each([
    ["jordan@gmail.com"],
    ["x9demo@mail.uwaterloo.ca"],
    ["x9demo@uwaterloo.com"],
    ["x9demo@uwaterloo.ca.evil.com"],
    ["x9demo@uwaterloo.ca."],
    ["x9demo@"],
  ])("refuses %s as not a UW address: exactly @uwaterloo.ca, no subdomains (AU-04, AU-07)", (address) => {
    expect(emailProblem(address)).toBe("notUw");
  });

  it.each([
    ["x9demo", "no @ at all (AU-04)"],
    ["x9demo uwaterloo.ca", "no @ at all (AU-04)"],
    ["@uwaterloo.ca", "an empty local part"],
    [".x9demo@uwaterloo.ca", "a local part that starts with a dot"],
    ["x9demo.@uwaterloo.ca", "a local part that ends with a dot"],
    ["+x9demo@uwaterloo.ca", "a local part that starts with a symbol"],
    ["j4..lee@uwaterloo.ca", "two dots in a row"],
    ["j4 lee@uwaterloo.ca", "a space inside"],
    ["x9demo@x@uwaterloo.ca", "two @ signs"],
    ["j4lée@uwaterloo.ca", "a letter outside a to z"],
    [`${"a".repeat(242)}@uwaterloo.ca`, "255 characters, over the 254 limit"],
  ])("refuses %s as malformed: %s (AU-07)", (address) => {
    expect(emailProblem(address)).toBe("malformed");
  });
});

describe("normaliseEmail", () => {
  it("trims and lower-cases the address, as it is sent and shown (AU-08)", () => {
    expect(normaliseEmail("  X9Demo@UWaterloo.CA \n")).toBe("x9demo@uwaterloo.ca");
  });
});

describe("codeDigits", () => {
  it.each([
    ["123456", "123456"],
    ["123 456", "123456"],
    ["123-456", "123456"],
    ["Your code: 424242.", "424242"],
    ["12a3b4", "1234"],
    ["1234567", "123456"],
    ["123 456 789", "123456"],
    ["", ""],
  ])("turns %j into %j: digits only, at most six, non-digits dropped first (AU-12, AU-13, BUG-25)", (typed, kept) => {
    expect(codeDigits(typed)).toBe(kept);
  });
});
