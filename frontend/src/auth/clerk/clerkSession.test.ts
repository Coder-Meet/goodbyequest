import { describe, expect, it, vi } from "vitest";
import { type ClerkAuthSnapshot, type ClerkUserFields, displayName, noRedirect, toAuthContextValue, toAuthUser } from "./clerkSession";

const clerkUser = (fields: Partial<ClerkUserFields> = {}): ClerkUserFields => ({
  id: "user_2abc",
  firstName: "Jane",
  lastName: "Doe",
  primaryEmailAddress: { emailAddress: "x2demo@uwaterloo.ca" },
  hasImage: true,
  imageUrl: "https://img.clerk.com/jane.png",
  ...fields,
});

function snapshot(fields: Partial<ClerkAuthSnapshot> = {}): ClerkAuthSnapshot {
  return {
    isLoaded: true,
    isSignedIn: true,
    user: clerkUser(),
    getToken: vi.fn<ClerkAuthSnapshot["getToken"]>(() => Promise.resolve("jwt")),
    signOut: vi.fn<ClerkAuthSnapshot["signOut"]>(() => Promise.resolve()),
    ...fields,
  };
}

describe("toAuthContextValue", () => {
  it("is loading until Clerk has loaded", () => {
    expect(toAuthContextValue(snapshot({ isLoaded: false, isSignedIn: undefined, user: undefined }))).toMatchObject({
      status: "loading",
      user: null,
    });
  });

  it("is loading while Clerk reports a session but not yet its user", () => {
    expect(toAuthContextValue(snapshot({ user: null }))).toMatchObject({ status: "loading", user: null });
  });

  it("is signed in with the user Clerk reports", () => {
    expect(toAuthContextValue(snapshot())).toMatchObject({
      status: "signedIn",
      user: { id: "user_2abc", email: "x2demo@uwaterloo.ca", name: "Jane Doe", avatarUrl: "https://img.clerk.com/jane.png" },
    });
  });

  it("is signed out for a pending session, which Clerk reports as not signed in (BUG-22)", () => {
    // useAuth({ treatPendingAsSignedOut: true }) answers isSignedIn: false; useUser still has a user.
    expect(toAuthContextValue(snapshot({ isSignedIn: false }))).toMatchObject({ status: "signedOut", user: null });
  });

  it("asks Clerk for a token on every call, keeping no copy of its own (G-07, adapter half)", async () => {
    // Clerk alone decides when a token is stale. That it mints a fresh one after a long idle
    // spell is manual check 6; here the adapter must hand back whatever Clerk returns each time.
    const getToken = vi.fn<ClerkAuthSnapshot["getToken"]>().mockResolvedValueOnce("jwt-1").mockResolvedValueOnce("jwt-2");
    const session = toAuthContextValue(snapshot({ getToken }));

    await expect(session.getToken()).resolves.toBe("jwt-1");
    await expect(session.getToken()).resolves.toBe("jwt-2");
    expect(getToken).toHaveBeenNthCalledWith(1, undefined);
    expect(getToken).toHaveBeenNthCalledWith(2, undefined);
  });

  it("skips Clerk’s token cache when asked for a fresh token (G-08)", async () => {
    const getToken = vi.fn<ClerkAuthSnapshot["getToken"]>(() => Promise.resolve("fresh"));
    const session = toAuthContextValue(snapshot({ getToken }));
    await session.getToken({ forceRefresh: true });
    await session.getToken({ forceRefresh: false });
    expect(getToken).toHaveBeenNthCalledWith(1, { skipCache: true });
    expect(getToken).toHaveBeenNthCalledWith(2, undefined);
  });

  it("signs out without letting Clerk redirect, so the app chooses where to go", async () => {
    const signOut = vi.fn<ClerkAuthSnapshot["signOut"]>(() => Promise.resolve());
    await toAuthContextValue(snapshot({ signOut })).signOut();
    expect(signOut).toHaveBeenCalledWith(noRedirect);
  });
});

describe("toAuthUser", () => {
  it("leaves out Clerk’s generated avatar, so the app can draw its own", () => {
    expect(toAuthUser(clerkUser({ hasImage: false })).avatarUrl).toBeNull();
  });

  it("copes with an account that has no primary address", () => {
    expect(toAuthUser(clerkUser({ primaryEmailAddress: null }))).toMatchObject({ email: "", name: "Jane Doe" });
  });
});

describe("displayName", () => {
  const email = "x2demo@uwaterloo.ca";

  it.each([
    ["a real first and last name", { firstName: "Jane", lastName: "Doe" }, "Jane Doe"],
    ["a first name only", { firstName: "Jane", lastName: null }, "Jane"],
    ["a last name only", { firstName: null, lastName: "Doe" }, "Doe"],
    ["names with stray spaces", { firstName: "  Jane ", lastName: " Doe  " }, "Jane Doe"],
    ["a real first name with the placeholder last name", { firstName: "Jane", lastName: "." }, "Jane"],
    ["the sign-up auto-fill (local part and '.')", { firstName: "x2demo", lastName: "." }, null],
    ["the auto-fill without a last name", { firstName: "x2demo", lastName: null }, null],
    ["no names at all", { firstName: null, lastName: null }, null],
    ["blank names", { firstName: " ", lastName: "" }, null],
  ])("handles %s", (_name, fields, expected) => {
    expect(displayName(clerkUser(fields), email)).toBe(expected);
  });
});
