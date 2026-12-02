import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DEFAULT_DESTINATION, destinationAfterSignIn, safeDestination, signInPathFor, useDestinationAfterSignIn } from "./returnTo";

describe("safeDestination", () => {
  it.each([
    ["/app/chat", "/app/chat"],
    ["/app/courses/CS%20341", "/app/courses/CS%20341"],
    ["/app/schedule?schedule=412", "/app/schedule?schedule=412"],
    ["/app/watchlist?unsubscribe=true#top", "/app/watchlist?unsubscribe=true#top"],
    ["/app/chat/9254", "/app/chat/9254"],
    // Normalised the way the browser would resolve it, and still inside /app/.
    ["/app/courses/../watchlist", "/app/watchlist"],
    ["/app/courses/CS 341", "/app/courses/CS%20341"],
  ])("honours %j as %j (AU-27)", (candidate, expected) => {
    expect(safeDestination(candidate)).toBe(expected);
  });

  it.each([
    ["an absolute URL", "https://evil.example/app/chat"],
    ["a protocol-relative URL", "//evil.example/app/chat"],
    ["a backslash that browsers read as a slash", "/\\evil.example"],
    ["a backslash later in the path", "/app/\\\\evil.example"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a data: URL", "data:text/html,<script>alert(1)</script>"],
    ["a path without a leading slash", "app/chat"],
    ["the landing page", "/"],
    ["the sign-in page", "/auth"],
    ["/app itself", "/app"],
    ["a look-alike prefix", "/application"],
    ["a look-alike segment", "/app-admin/x"],
    ["a path that climbs out of /app/", "/app/../auth"],
    ["an encoded climb out of /app/", "/app/%2e%2e/auth"],
    ["an encoded climb with mixed case", "/app/%2E%2e/%2e%2E/evil"],
    ["a tab, which URL parsing would strip", "/app/\tchat"],
    ["a tab that turns into a protocol-relative URL once stripped", "/\t/evil.example/app/x"],
    ["an encoded slash pair after the leading slash", "/%2F%2Fevil.example"],
    ["a newline", "/app/chat\n"],
    ["a null character", "/app/chat\u0000"],
    ["a DEL character", "/app/chat\u007f"],
    // Each of these would make URL parsing throw if it got that far.
    ["a protocol-relative URL with a broken host", "//[evil"],
    ["a backslash URL with a broken host", "/\\[evil"],
    ["a tab URL with a broken host", "/\t/[evil"],
    ["an empty string", ""],
    ["something far too long", `/app/${"a".repeat(2048)}`],
  ])("refuses %s (open redirect)", (_name, candidate) => {
    expect(safeDestination(candidate)).toBeNull();
  });

  it.each([null, undefined])("refuses %s", (candidate) => {
    expect(safeDestination(candidate)).toBeNull();
  });
});

describe("signInPathFor", () => {
  it("carries the current page, query and fragment as the destination (AU-27)", () => {
    expect(signInPathFor({ pathname: "/app/courses/CS%20341", search: "?tab=reviews", hash: "#sections" })).toBe(
      "/auth?redirect=%2Fapp%2Fcourses%2FCS%2520341%3Ftab%3Dreviews%23sections",
    );
  });

  it("leaves the destination out when it would not be honoured", () => {
    expect(signInPathFor({ pathname: "/app", search: "", hash: "" })).toBe("/auth");
  });
});

describe("destinationAfterSignIn", () => {
  it("reads the redirect parameter back exactly (AU-27)", () => {
    const signIn = signInPathFor({ pathname: "/app/courses/CS%20341", search: "", hash: "" });
    expect(destinationAfterSignIn(signIn.slice(signIn.indexOf("?")))).toBe("/app/courses/CS%20341");
  });

  it.each([
    ["no parameter", ""],
    ["an empty parameter", "?redirect="],
    ["an outside URL", "?redirect=https%3A%2F%2Fevil.example"],
    ["a protocol-relative URL", "?redirect=%2F%2Fevil.example"],
    ["a backslash URL", "?redirect=%2F%5Cevil.example"],
    ["a page outside the app", "?redirect=%2Fauth"],
  ])("falls back to the chat for %s (AU-02)", (_name, search) => {
    expect(destinationAfterSignIn(search)).toBe(DEFAULT_DESTINATION);
    expect(DEFAULT_DESTINATION).toBe("/app/chat");
  });

  it("uses the first redirect parameter when there are several", () => {
    expect(destinationAfterSignIn("?redirect=%2Fapp%2Fwatchlist&redirect=%2Fapp%2Fsettings")).toBe("/app/watchlist");
  });
});

describe("useDestinationAfterSignIn", () => {
  it("reads the current location", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter
        initialEntries={["/auth?redirect=%2Fapp%2Fschedule%3Fschedule%3D5"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {children}
      </MemoryRouter>
    );
    const { result } = renderHook(() => useDestinationAfterSignIn(), { wrapper });
    expect(result.current).toBe("/app/schedule?schedule=5");
  });
});
