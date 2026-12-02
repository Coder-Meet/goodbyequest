import { describe, expect, it } from "vitest";
import { canWatch, openSeats, seatStatus, toSeats } from "./seats";

describe("seatStatus (CO-31, CO-32, WL-11)", () => {
  it.each([
    [0, 0, "unknown"],
    [5, 0, "unknown"],
    [0, 100, "open"],
    [89, 100, "open"],
    [90, 100, "nearlyFull"],
    [99, 100, "nearlyFull"],
    [100, 100, "full"],
    [127, 125, "full"],
  ] as const)("%i of %i is %s", (enrolled, capacity, status) => {
    expect(seatStatus(enrolled, capacity)).toBe(status);
  });
});

describe("openSeats (PC-07)", () => {
  it("never goes below zero", () => {
    expect(openSeats(127, 125)).toBe(0);
    expect(openSeats(20, 100)).toBe(80);
  });
});

describe("canWatch (CO-33)", () => {
  it("allows watching only a full section with a known capacity", () => {
    expect(canWatch(125, 125)).toBe(true);
    expect(canWatch(127, 125)).toBe(true);
    expect(canWatch(124, 125)).toBe(false);
    expect(canWatch(0, 0)).toBe(false);
  });
});

describe("toSeats", () => {
  it("bundles the numbers with their status", () => {
    expect(toSeats(127, 125)).toEqual({ enrolled: 127, capacity: 125, status: "full", open: 0 });
  });
});
