import { describe, expect, it } from "vitest";
import { cleanLocation } from "./location";

describe("cleanLocation (CO-30)", () => {
  it.each([
    ["UW U", { kind: "tba" }],
    ["U", { kind: "tba" }],
    ["UW", { kind: "tba" }],
    ["TBA", { kind: "tba" }],
    ["", { kind: "tba" }],
    [null, { kind: "tba" }],
    ["ONLN ONLINE", { kind: "online" }],
    ["Online", { kind: "online" }],
    ["UW MC 4020", { kind: "room", text: "MC 4020" }],
    ["U MC  4020", { kind: "room", text: "MC 4020" }],
    ["MC 4020", { kind: "room", text: "MC 4020" }],
  ] as const)("reads %j", (location, expected) => {
    expect(cleanLocation(location)).toEqual(expected);
  });

  it("adds the building code and name when the backend knows them", () => {
    expect(cleanLocation("UW MC 4020", "MC", "Mathematics & Computer Building")).toEqual({
      kind: "room",
      text: "MC 4020",
      building: "MC",
      buildingName: "Mathematics & Computer Building",
    });
    expect(cleanLocation("MC 4020", " ", null)).toEqual({ kind: "room", text: "MC 4020" });
  });
});
