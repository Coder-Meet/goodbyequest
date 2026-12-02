import { describe, expect, it } from "vitest";
import { ApiError } from "@/api";
import { listFailure, moreFailure } from "./failure";

const at = new Date(2026, 10, 19, 15, 24);

describe("failures said in place (CO-15, CO-17, DESIGN-SPEC m.6)", () => {
  it("says the search timed out, when, and that the search is kept", () => {
    expect(listFailure(new ApiError({ kind: "timeout" }), at)).toEqual({
      text: "Couldn’t load courses. The search timed out at 15:24. Your search and filters are kept.",
      time: "15:24",
    });
  });

  it("says a later page failed and the courses above stay", () => {
    expect(moreFailure(new ApiError({ kind: "timeout" }), at).text).toBe("Couldn’t load more courses. The request timed out at 15:24; the courses above stay.");
  });

  it("words each kind of failure, and anything else plainly, never with the server’s own text", () => {
    const said = (error: unknown) => listFailure(error, at).text;
    expect(said(new ApiError({ kind: "network" }))).toContain("The server couldn’t be reached at 15:24.");
    expect(said(new ApiError({ kind: "server", status: 500, serverMessage: "Traceback (most recent call last)" }))).toBe(
      "Couldn’t load courses. The server ran into a problem at 15:24. Your search and filters are kept.",
    );
    expect(said(new ApiError({ kind: "rate_limited", status: 429 }))).toContain("The server asked for fewer requests at 15:24.");
    expect(said(new ApiError({ kind: "contract" }))).toContain("The search failed at 15:24.");
    expect(said(new TypeError("Failed to fetch"))).toBe("Couldn’t load courses. The search failed at 15:24. Your search and filters are kept.");
  });
});
