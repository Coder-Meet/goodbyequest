import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { useSession } from "../AuthContext";
import { useEmailCodeFlow } from "../EmailCodeFlowContext";
import type { EmailCodeFlow } from "../flow";
import type { AuthContextValue } from "../types";
import { createClerkAuthProvider } from "./ClerkAuthProvider";
import { type ClerkUserFields, noRedirect } from "./clerkSession";
import { createFakeClerk, EXISTING_EMAIL, type FakeClerk, NEW_SESSION_ID, VALID_CODE } from "./testing/fakeClerk";

// Clerk itself cannot run here (it loads its script from Clerk's CDN), so the module is replaced
// by a stand-in whose hooks return what each test sets. What is checked is the adapter's wiring.
interface MockClerkState {
  providerProps: Record<string, unknown>[];
  authOptions: unknown[];
  auth: {
    isLoaded: boolean;
    isSignedIn: boolean | undefined;
    getToken: Mock<(options?: { skipCache?: boolean }) => Promise<string | null>>;
    signOut: Mock<(callback: () => void) => Promise<void>>;
  };
  user: ClerkUserFields | null;
  legacyLoaded: boolean;
  flowSource: FakeClerk["source"] | null;
  instance: { session: { status: string } | null; signOut: Mock<(callback: () => void) => Promise<void>> };
}

const mockClerk = vi.hoisted(
  (): MockClerkState => ({
    providerProps: [],
    authOptions: [],
    auth: {
      isLoaded: false,
      isSignedIn: undefined,
      getToken: vi.fn<(options?: { skipCache?: boolean }) => Promise<string | null>>(() => Promise.resolve("jwt")),
      signOut: vi.fn<(callback: () => void) => Promise<void>>(() => Promise.resolve()),
    },
    user: null,
    legacyLoaded: false,
    flowSource: null,
    instance: { session: null, signOut: vi.fn<(callback: () => void) => Promise<void>>(() => Promise.resolve()) },
  }),
);

vi.mock("@clerk/react", () => ({
  ClerkProvider: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) => {
    mockClerk.providerProps.push(props);
    return children;
  },
  useAuth: (options: unknown) => {
    mockClerk.authOptions.push(options);
    return mockClerk.auth;
  },
  useUser: () => ({ user: mockClerk.user }),
  useClerk: () => mockClerk.instance,
}));

vi.mock("@clerk/react/legacy", () => {
  const source = () => {
    if (mockClerk.flowSource === null) throw new Error("The test did not set up the fake Clerk.");
    return mockClerk.flowSource;
  };
  return {
    useSignIn: () =>
      mockClerk.legacyLoaded
        ? { isLoaded: true, signIn: source().signIn, setActive: (params: { session: string }) => source().setActive(params) }
        : { isLoaded: false },
    useSignUp: () => (mockClerk.legacyLoaded ? { isLoaded: true, signUp: source().signUp } : { isLoaded: false }),
  };
});

const JANE: ClerkUserFields = {
  id: "user_2abc",
  firstName: "Jane",
  lastName: "Doe",
  primaryEmailAddress: { emailAddress: "x2demo@uwaterloo.ca" },
  hasImage: false,
  imageUrl: "https://img.clerk.com/default.png",
};

let session: AuthContextValue | undefined;
let flow: EmailCodeFlow | undefined;
let fakeClerk: FakeClerk;

function Probe() {
  session = useSession();
  flow = useEmailCodeFlow();
  return <p>{session.status}</p>;
}

function current<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("The probe has not rendered.");
  return value;
}

function renderProvider(navigation?: Parameters<typeof createClerkAuthProvider>[1]) {
  const Provider = createClerkAuthProvider("pk_test_example", navigation);
  const tree = () => (
    <Provider>
      <Probe />
    </Provider>
  );
  const result = render(tree());
  return { ...result, update: () => result.rerender(tree()) };
}

beforeEach(() => {
  fakeClerk = createFakeClerk();
  mockClerk.providerProps = [];
  mockClerk.authOptions = [];
  mockClerk.auth.isLoaded = false;
  mockClerk.auth.isSignedIn = undefined;
  mockClerk.user = null;
  mockClerk.legacyLoaded = false;
  mockClerk.flowSource = fakeClerk.source;
  mockClerk.instance.session = null;
  session = undefined;
  flow = undefined;
});

describe("createClerkAuthProvider", () => {
  it("gives Clerk the key and sends a Clerk-initiated sign-out to the home page", () => {
    renderProvider();
    expect(mockClerk.providerProps[0]).toEqual({ publishableKey: "pk_test_example", afterSignOutUrl: "/" });
  });

  it("gives Clerk the router’s navigate functions when it has them", () => {
    const navigation = { push: vi.fn(), replace: vi.fn() };
    renderProvider(navigation);
    expect(mockClerk.providerProps[0]).toMatchObject({ routerPush: navigation.push, routerReplace: navigation.replace });
  });

  it("asks Clerk to treat a pending session as signed out (BUG-22)", () => {
    renderProvider();
    expect(mockClerk.authOptions).not.toHaveLength(0);
    for (const options of mockClerk.authOptions) expect(options).toEqual({ treatPendingAsSignedOut: true });
  });

  it("publishes loading, then the signed-in user, then signed out", () => {
    const { update } = renderProvider();
    expect(current(session)).toMatchObject({ status: "loading", user: null });

    mockClerk.auth.isLoaded = true;
    mockClerk.auth.isSignedIn = true;
    mockClerk.user = JANE;
    update();
    expect(current(session)).toMatchObject({
      status: "signedIn",
      user: { id: "user_2abc", email: "x2demo@uwaterloo.ca", name: "Jane Doe", avatarUrl: null },
    });

    mockClerk.auth.isSignedIn = false;
    update();
    expect(current(session)).toMatchObject({ status: "signedOut", user: null });
    expect(screen.getByText("signedOut")).toBeVisible();
  });

  it("passes token requests and sign-out through to Clerk", async () => {
    mockClerk.auth.isLoaded = true;
    renderProvider();
    await current(session).getToken({ forceRefresh: true });
    await current(session).signOut();
    expect(mockClerk.auth.getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(mockClerk.auth.signOut).toHaveBeenCalledWith(noRedirect);
  });
});

describe("the Clerk email-code flow it publishes", () => {
  it("is not ready until Clerk’s sign-in and sign-up have loaded (AU-21)", () => {
    const { update } = renderProvider();
    expect(current(flow).ready).toBe(false);

    mockClerk.legacyLoaded = true;
    update();
    expect(current(flow).ready).toBe(true);
  });

  it("keeps the same object while readiness is unchanged", () => {
    mockClerk.legacyLoaded = true;
    const { update } = renderProvider();
    const first = current(flow);
    update();
    expect(current(flow)).toBe(first);
  });

  it("keeps the attempt in progress across re-renders and reads the current Clerk session", async () => {
    mockClerk.legacyLoaded = true;
    const { update } = renderProvider();

    await act(() => current(flow).start(EXISTING_EMAIL));
    update();
    mockClerk.instance.session = { status: "active" };
    await expect(current(flow).verify(VALID_CODE)).resolves.toEqual({ status: "complete" });
    expect(fakeClerk.setActive).toHaveBeenCalledWith({ session: NEW_SESSION_ID });
  });

  it("ends a pending session through Clerk without letting Clerk navigate", async () => {
    mockClerk.legacyLoaded = true;
    renderProvider();
    await act(() => current(flow).start(EXISTING_EMAIL));
    // Clerk activated the session, but left it pending (a session task the app cannot show).
    fakeClerk.setActive.mockImplementationOnce(() => {
      mockClerk.instance.session = { status: "pending" };
      return Promise.resolve();
    });

    await expect(current(flow).verify(VALID_CODE)).rejects.toMatchObject({ code: "needs_unsupported_field" });
    expect(mockClerk.instance.signOut).toHaveBeenCalledWith(noRedirect);
  });
});
