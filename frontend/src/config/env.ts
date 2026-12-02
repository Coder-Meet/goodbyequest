/**
 * True only in a build made with `--mode demo`. vite.config.ts replaces the flag with a literal,
 * so in every other build this is the constant `false` and the bundler drops the demo import.
 * Nothing at runtime (no query parameter, no stored value) can turn demo mode on.
 */
export const IS_DEMO = import.meta.env.VITE_DEMO_MODE === "1";

export interface AppEnv {
  clerkPublishableKey: string;
  /** Origin the API is called on, without a trailing slash. Empty means same-origin `/api`. */
  apiBaseUrl: string;
}

export type EnvResult = { ok: true; env: AppEnv } | { ok: false; problems: string[] };

export interface RawEnv {
  VITE_CLERK_PUBLISHABLE_KEY?: string | undefined;
  VITE_API_URL?: string | undefined;
}

const CLERK_KEY_PREFIXES = ["pk_test_", "pk_live_"] as const;

/**
 * The same test Clerk applies when it loads (`isPublishableKey` in @clerk/shared): a pk_test_ or
 * pk_live_ prefix, then the instance's host, base64-encoded, ending in "$". A key that passes a
 * looser check makes Clerk throw on load, which shows a loader and then the crash screen instead of
 * the configuration screen (G-20).
 */
function isClerkPublishableKey(key: string): boolean {
  const [, , encodedHost, ...rest] = key.split("_");
  if (rest.length > 0 || encodedHost === undefined || !CLERK_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return false;
  }
  let decoded: string;
  try {
    decoded = atob(encodedHost);
  } catch {
    // atob throws on text that is not base64.
    return false;
  }
  const host = decoded.slice(0, -1);
  return decoded.endsWith("$") && !host.includes("$") && host.includes(".");
}

function isHttpUrl(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    // new URL throws on anything that is not an absolute URL.
    return false;
  }
}

/**
 * Validates the variables a live (non-demo) build needs. Problems name the variable, never its
 * value. Written by hand on purpose: this runs in the entry chunk of every page, and two string
 * checks do not justify loading a schema library before the landing page can paint.
 */
export function parseEnv(raw: RawEnv): EnvResult {
  const clerkPublishableKey = raw.VITE_CLERK_PUBLISHABLE_KEY?.trim() ?? "";
  const apiUrl = raw.VITE_API_URL?.trim() ?? "";
  const problems: string[] = [];

  if (clerkPublishableKey === "") {
    problems.push("VITE_CLERK_PUBLISHABLE_KEY is not set.");
  } else if (!isClerkPublishableKey(clerkPublishableKey)) {
    problems.push("VITE_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key (pk_test_… or pk_live_…).");
  }
  if (apiUrl !== "" && !isHttpUrl(apiUrl)) {
    problems.push("VITE_API_URL must be an absolute http(s) URL, or unset to use same-origin /api.");
  }

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, env: { clerkPublishableKey, apiBaseUrl: apiUrl.replace(/\/+$/, "") } };
}

/**
 * Reads the build's environment. Demo builds do not call this: they need no key and always use
 * same-origin `/api`, which the mock handlers answer.
 */
export function readEnv(): EnvResult {
  // Each variable is named in full so Vite inlines only these two, not the whole env object.
  return parseEnv({
    VITE_CLERK_PUBLISHABLE_KEY: import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
    VITE_API_URL: import.meta.env.VITE_API_URL,
  });
}
