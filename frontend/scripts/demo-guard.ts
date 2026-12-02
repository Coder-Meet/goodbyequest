export interface DemoGuardInput {
  /** Vite mode: "development", "production", "demo" or "test". */
  mode: string;
  /** VITE_DEMO_MODE as Vite resolved it from the env files and the process environment. */
  demoFlag: string | undefined;
  /** VERCEL_ENV from the process environment. */
  vercelEnv: string | undefined;
}

/**
 * Decides whether this run is a demo build, and throws wherever demo mode must never be reachable.
 *
 * Demo mode replaces sign-in and the backend with fakes, so the only way in is `--mode demo`
 * (which loads .env.demo). A flag set by any other route, such as a stray .env.local line or a
 * Vercel environment variable, fails the build instead of quietly switching the app to fake data.
 */
export function resolveDemoMode({ mode, demoFlag, vercelEnv }: DemoGuardInput): boolean {
  const requested = demoFlag !== undefined && demoFlag !== "";

  if (!requested) {
    if (mode === "demo") {
      throw new Error('Mode "demo" needs VITE_DEMO_MODE=1 from .env.demo, but the flag is not set.');
    }
    return false;
  }
  if (demoFlag !== "1") {
    throw new Error(`VITE_DEMO_MODE must be "1" or unset, but it is "${demoFlag}".`);
  }
  if (mode !== "demo") {
    throw new Error(
      `VITE_DEMO_MODE is set but the mode is "${mode}". Demo mode is only available through --mode demo.`,
    );
  }
  if (vercelEnv === "production") {
    throw new Error("Demo mode cannot be built for the Vercel production environment.");
  }
  return true;
}
