/**
 * The environment variables that may reach the browser.
 *
 * Clerk's SDK reads `import.meta.env` as a whole object, so Vite inlines every `VITE_*` variable present
 * at build time into the bundle. On Vercel that includes the `VITE_VERCEL_*` system variables (the
 * commit author's name, the last commit message, the repository and project ids) and any stray
 * project variable. Everything else is removed from `process.env` before Vite reads the environment.
 */
export const CLIENT_ENV: readonly string[] = ["VITE_API_URL", "VITE_CLERK_PUBLISHABLE_KEY", "VITE_DEMO_MODE"];

/** Delete every `VITE_*` variable not in CLIENT_ENV from `env`. Returns the names removed. */
export function dropUnlistedClientEnv(env: Record<string, string | undefined>): string[] {
  const removed = Object.keys(env).filter((key) => key.startsWith("VITE_") && !CLIENT_ENV.includes(key));
  for (const key of removed) delete env[key];
  return removed.sort();
}
