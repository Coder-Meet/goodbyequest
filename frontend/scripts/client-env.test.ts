import { describe, expect, it } from "vitest";
import { CLIENT_ENV, dropUnlistedClientEnv } from "./client-env";

describe("dropUnlistedClientEnv", () => {
  it("keeps only the listed VITE_ variables and leaves the rest of the environment alone", () => {
    const env: Record<string, string | undefined> = {
      VITE_API_URL: "https://api.example",
      VITE_CLERK_PUBLISHABLE_KEY: "pk_test_x",
      VITE_DEMO_MODE: "",
      VITE_VERCEL_GIT_COMMIT_MESSAGE: "fix: something private",
      VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME: "Someone",
      VITE_GOOGLE_CLIENT_ID: "123.apps.googleusercontent.com",
      VERCEL_ENV: "production",
      PATH: "/usr/bin",
    };
    expect(dropUnlistedClientEnv(env)).toEqual([
      "VITE_GOOGLE_CLIENT_ID", "VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME", "VITE_VERCEL_GIT_COMMIT_MESSAGE",
    ]);
    expect(Object.keys(env).sort()).toEqual([...CLIENT_ENV, "PATH", "VERCEL_ENV"].sort());
  });
});
