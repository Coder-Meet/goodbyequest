import { describe, expect, it } from "vitest";
import { describeError, isChunkLoadError } from "./errorInfo";

describe("isChunkLoadError (SH-14)", () => {
  it.each([
    ["Chromium", new TypeError("Failed to fetch dynamically imported module: https://www.goodbyequest.com/assets/ChatPage-1a2b.js")],
    ["Firefox", new TypeError("error loading dynamically imported module: https://www.goodbyequest.com/assets/ChatPage-1a2b.js")],
    ["Safari", new TypeError("Importing a module script failed.")],
    ["Safari, HTML instead of the old chunk", new TypeError("'text/html' is not a valid JavaScript MIME type.")],
    ["Vite’s CSS preload", new Error("Unable to preload CSS for /assets/ChatPage-1a2b.css")],
  ])("recognises %s", (_browser, error) => {
    expect(isChunkLoadError(error)).toBe(true);
  });

  it.each([
    ["a render error", new TypeError("Cannot read properties of undefined (reading 'sections')")],
    ["a failed API call", new Error("API error: network")],
    ["a string that mentions the words", "Failed to fetch dynamically imported module"],
    ["nothing", undefined],
  ])("does not mistake %s for one", (_case, error) => {
    expect(isChunkLoadError(error)).toBe(false);
  });
});

describe("describeError", () => {
  it("gives an error’s name and message", () => {
    expect(describeError(new TypeError("x is not a function"))).toBe("TypeError: x is not a function");
  });

  it("gives the name alone when there is no message", () => {
    expect(describeError(new RangeError())).toBe("RangeError");
  });

  it("passes a thrown string through", () => {
    expect(describeError("boom")).toBe("boom");
  });

  it.each([undefined, null, "", 42, { detail: "x" }])("says 'Unknown error' for %j", (value) => {
    expect(describeError(value)).toBe("Unknown error");
  });
});
