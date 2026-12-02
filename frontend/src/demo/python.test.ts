import { describe, expect, it } from "vitest";
import { microsOf, parsePyStr, pyIsoformat, pyStr } from "./python";

describe("Python datetime formats", () => {
  it("writes str(datetime) with six fractional digits and the UTC offset", () => {
    expect(pyStr(parsePyStr("2026-11-19 14:31:08.224117+00:00"))).toBe("2026-11-19 14:31:08.224117+00:00");
  });

  it("leaves the fraction out when the microseconds are zero, as Python does", () => {
    expect(pyStr(microsOf(new Date("2026-03-10T15:00:00Z")))).toBe("2026-03-10 15:00:00+00:00");
  });

  it("can omit the offset, like the naive review timestamps", () => {
    expect(pyStr(parsePyStr("2026-03-09 18:22:10.166073"), { offset: false })).toBe("2026-03-09 18:22:10.166073");
  });

  it("writes isoformat() with a T and +00:00, never JavaScript's Z", () => {
    expect(pyIsoformat(microsOf(new Date("2026-11-19T14:45:28.575Z")))).toBe("2026-11-19T14:45:28.575000+00:00");
  });

  it("reads a value without an offset as UTC", () => {
    expect(parsePyStr("2026-03-09 18:22:10.166073")).toBe(Date.parse("2026-03-09T18:22:10Z") * 1000 + 166_073);
  });

  it("refuses anything that is not str(datetime)", () => {
    expect(() => parsePyStr("2026-03-09T18:22:10Z")).toThrow("Not a Python datetime");
  });
});
