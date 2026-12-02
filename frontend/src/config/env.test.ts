import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

/** base64("clerk.example.com$"), the shape Clerk's keys have. */
const KEY = "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k";
const keyFor = (prefix: string, decoded: string) => `${prefix}${btoa(decoded).replace(/=+$/, "")}`;

describe("parseEnv", () => {
  it("accepts a publishable key and defaults to same-origin API calls", () => {
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: KEY })).toEqual({
      ok: true,
      env: { clerkPublishableKey: KEY, apiBaseUrl: "" },
    });
  });

  it("treats a blank API URL as unset and strips trailing slashes from a real one", () => {
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: KEY, VITE_API_URL: "  " })).toMatchObject({
      env: { apiBaseUrl: "" },
    });
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: KEY, VITE_API_URL: "https://api.example.com//" })).toMatchObject({
      env: { apiBaseUrl: "https://api.example.com" },
    });
  });

  it.each([undefined, "", "   "])("reports a missing key (%j)", (value) => {
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: value })).toEqual({
      ok: false,
      problems: ["VITE_CLERK_PUBLISHABLE_KEY is not set."],
    });
  });

  it("accepts a live key", () => {
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: keyFor("pk_live_", "clerk.goodbyequest.com$") })).toMatchObject({ ok: true });
  });

  it.each([
    "sk_test_abc",
    "pk_test_",
    "not-a-key",
    "pk_prod_abc",
    "pk_test_abc def",
    // Shaped like a key, but Clerk would refuse it on load (G-20):
    "pk_test_x",
    keyFor("pk_test_", "clerk.example.com"),
    keyFor("pk_test_", "localhost$"),
    keyFor("pk_test_", "clerk.$example.com$"),
    `${KEY}_extra`,
    keyFor("sk_live_", "clerk.example.com$"),
  ])(
    "rejects %j as a publishable key",
    (value) => {
      expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: value })).toEqual({
        ok: false,
        problems: ["VITE_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key (pk_test_… or pk_live_…)."],
      });
    },
  );

  it("ignores whitespace around a pasted key", () => {
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: `  ${KEY}\n` })).toMatchObject({ env: { clerkPublishableKey: KEY } });
  });

  it.each(["/api", "api.example.com", "ftp://api.example.com"])("rejects %j as an API URL", (value) => {
    expect(parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: KEY, VITE_API_URL: value })).toEqual({
      ok: false,
      problems: ["VITE_API_URL must be an absolute http(s) URL, or unset to use same-origin /api."],
    });
  });

  it("never repeats a variable’s value in a problem", () => {
    const secretLooking = "sk_live_do_not_print_me";
    const result = parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: secretLooking, VITE_API_URL: "nope" });
    expect(result).toMatchObject({ ok: false, problems: [expect.any(String), expect.any(String)] });
    expect(JSON.stringify(result)).not.toContain(secretLooking);
    expect(JSON.stringify(result)).not.toContain("nope");
  });
});
