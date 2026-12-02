import { beforeEach, describe, expect, it } from "vitest";
import { createDemoEmailCodeFlow, DEMO_CODES } from "./demoEmailCodeFlow";
import { demoSession, sessionStatus, setDemoSession } from "./demoSession";

const status = () => sessionStatus(demoSession.getState());

beforeEach(() => {
  setDemoSession("signedOut");
});

describe("the demo email-code flow", () => {
  it(`signs in an existing student with ${DEMO_CODES.valid}`, async () => {
    const flow = createDemoEmailCodeFlow();
    await expect(flow.start("jordan@uwaterloo.ca")).resolves.toEqual({ mode: "signin" });
    await expect(flow.verify(DEMO_CODES.valid)).resolves.toEqual({ status: "complete" });
    expect(status()).toBe("signedIn");
  });

  it('treats an address that starts with "new" as a sign-up, whatever its case and spacing', async () => {
    await expect(createDemoEmailCodeFlow().start(" New.Student@UWaterloo.ca ")).resolves.toEqual({ mode: "signup" });
  });

  it.each(["jordan@gmail.com", "jordan@uwaterloo.ca.evil.com", "uwaterloo.ca", ""])("sends no code to %j", async (email) => {
    const flow = createDemoEmailCodeFlow();
    await expect(flow.start(email)).rejects.toMatchObject({ name: "AuthFlowError", code: "unknown" });
    await expect(flow.verify(DEMO_CODES.valid)).rejects.toMatchObject({ code: "not_ready" });
  });

  it.each([
    [DEMO_CODES.invalid, "invalid_code"],
    [DEMO_CODES.expired, "expired_code"],
    ["123456", "invalid_code"],
  ])("rejects %s as %s and stays signed out", async (code, expected) => {
    const flow = createDemoEmailCodeFlow();
    await flow.start("jordan@uwaterloo.ca");
    await expect(flow.verify(code)).rejects.toMatchObject({ name: "AuthFlowError", code: expected });
    expect(status()).toBe("signedOut");
  });

  it("lets the student try again after a wrong code", async () => {
    const flow = createDemoEmailCodeFlow();
    await flow.start("jordan@uwaterloo.ca");
    await expect(flow.verify(DEMO_CODES.invalid)).rejects.toMatchObject({ code: "invalid_code" });
    await expect(flow.verify(DEMO_CODES.valid)).resolves.toEqual({ status: "complete" });
  });

  it("will not verify or resend before a code was sent, and resends after", async () => {
    const flow = createDemoEmailCodeFlow();
    await expect(flow.verify(DEMO_CODES.valid)).rejects.toMatchObject({ code: "not_ready" });
    await expect(flow.resend()).rejects.toMatchObject({ code: "not_ready" });
    await flow.start("jordan@uwaterloo.ca");
    await expect(flow.resend()).resolves.toBeUndefined();
    expect(status()).toBe("signedOut");
  });

  it("reports an existing session instead of signing in twice", async () => {
    setDemoSession("signedIn");
    const flow = createDemoEmailCodeFlow();
    await flow.start("jordan@uwaterloo.ca");
    await expect(flow.verify(DEMO_CODES.valid)).resolves.toEqual({ status: "alreadySignedIn" });
  });

  it("is not ready while the session is loading, like Clerk before it has loaded", async () => {
    setDemoSession("loading");
    const flow = createDemoEmailCodeFlow();
    expect(flow.ready).toBe(false);
    await expect(flow.start("jordan@uwaterloo.ca")).rejects.toMatchObject({ code: "not_ready" });
    setDemoSession("signedOut");
    expect(flow.ready).toBe(true);
  });
});
