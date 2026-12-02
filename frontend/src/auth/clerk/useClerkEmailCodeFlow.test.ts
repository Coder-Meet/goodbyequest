import { describe, expect, it, vi } from "vitest";
import { AuthFlowError } from "../flow";
import { createClerkEmailCodeFlow } from "./clerkEmailCodeFlow";
import { createFakeClerk, EXISTING_EMAIL, VALID_CODE } from "./testing/fakeClerk";
import { FLOW_LOAD_FAILED_MESSAGE, lazyFlowSteps } from "./useClerkEmailCodeFlow";

describe("lazyFlowSteps", () => {
  it("downloads the flow once, on first use, and keeps one attempt across the steps", async () => {
    const clerk = createFakeClerk();
    const load = vi.fn(() => Promise.resolve({ createClerkEmailCodeFlow }));
    const steps = lazyFlowSteps(() => clerk.source, load);
    expect(load).not.toHaveBeenCalled();

    await expect(steps.start(EXISTING_EMAIL)).resolves.toEqual({ mode: "signin" });
    await steps.resend();
    await expect(steps.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });

    expect(load).toHaveBeenCalledTimes(1);
    expect(clerk.sentCodes).toHaveLength(2);
  });

  it("rejects with our own sentence when the download fails, and tries again on the next call", async () => {
    const clerk = createFakeClerk();
    const load = vi
      .fn<() => Promise<{ createClerkEmailCodeFlow: typeof createClerkEmailCodeFlow }>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module: /assets/clerkEmailCodeFlow.js"))
      .mockResolvedValue({ createClerkEmailCodeFlow });
    const steps = lazyFlowSteps(() => clerk.source, load);

    const failure = await steps.start(EXISTING_EMAIL).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AuthFlowError);
    expect(failure).toMatchObject({ code: "unknown", message: FLOW_LOAD_FAILED_MESSAGE });

    await expect(steps.start(EXISTING_EMAIL)).resolves.toEqual({ mode: "signin" });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads the real module by default", async () => {
    const clerk = createFakeClerk();
    await expect(lazyFlowSteps(() => clerk.source).start(EXISTING_EMAIL)).resolves.toEqual({ mode: "signin" });
  });
});
