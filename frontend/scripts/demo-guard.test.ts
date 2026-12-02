import { describe, expect, it } from "vitest";
import { resolveDemoMode } from "./demo-guard";

describe("resolveDemoMode", () => {
  it.each(["development", "production", "test"])("is off in %s mode when the flag is not set", (mode) => {
    expect(resolveDemoMode({ mode, demoFlag: undefined, vercelEnv: undefined })).toBe(false);
    expect(resolveDemoMode({ mode, demoFlag: "", vercelEnv: "production" })).toBe(false);
  });

  it("is on for --mode demo with the flag from .env.demo", () => {
    expect(resolveDemoMode({ mode: "demo", demoFlag: "1", vercelEnv: undefined })).toBe(true);
    expect(resolveDemoMode({ mode: "demo", demoFlag: "1", vercelEnv: "preview" })).toBe(true);
  });

  it.each(["production", "development", "test"])("throws when the flag is set in %s mode", (mode) => {
    expect(() => resolveDemoMode({ mode, demoFlag: "1", vercelEnv: undefined })).toThrow(
      "Demo mode is only available through --mode demo",
    );
  });

  it("throws for a demo build on Vercel production", () => {
    expect(() => resolveDemoMode({ mode: "demo", demoFlag: "1", vercelEnv: "production" })).toThrow(
      "cannot be built for the Vercel production environment",
    );
  });

  it.each(["true", "0", "yes"])("throws for the unsupported flag value %j rather than guessing", (demoFlag) => {
    expect(() => resolveDemoMode({ mode: "demo", demoFlag, vercelEnv: undefined })).toThrow('must be "1" or unset');
  });

  it("throws when demo mode is asked for but .env.demo did not supply the flag", () => {
    expect(() => resolveDemoMode({ mode: "demo", demoFlag: undefined, vercelEnv: undefined })).toThrow(
      "needs VITE_DEMO_MODE=1",
    );
  });
});
