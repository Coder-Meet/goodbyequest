import { useClerk } from "@clerk/react";
import { useSignIn, useSignUp } from "@clerk/react/legacy";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AuthFlowError, type EmailCodeFlow } from "../flow";
import type { ClerkFlowSource, ClerkSessionState } from "./clerkEmailCodeFlow";
import { noRedirect } from "./clerkSession";

type FlowSteps = Omit<EmailCodeFlow, "ready">;

interface FlowModule {
  createClerkEmailCodeFlow: (getSource: () => ClerkFlowSource | null) => FlowSteps;
}

export const FLOW_LOAD_FAILED_MESSAGE = "We couldn’t load sign-in. Check your connection and reload the page.";

const loadFlowModule = (): Promise<FlowModule> => import("./clerkEmailCodeFlow");

/**
 * The flow's steps, with their code (the flow and Clerk's error table) downloaded on first use.
 * Only the sign-in page uses them, and this provider is part of every page's first load. A
 * failed download rejects like any other step, and the next call tries again.
 */
export function lazyFlowSteps(getSource: () => ClerkFlowSource | null, load = loadFlowModule): FlowSteps {
  let steps: Promise<FlowSteps> | undefined;
  const ready = () => {
    steps ??= load().then(
      ({ createClerkEmailCodeFlow }) => createClerkEmailCodeFlow(getSource),
      () => {
        steps = undefined;
        throw new AuthFlowError("unknown", FLOW_LOAD_FAILED_MESSAGE);
      },
    );
    return steps;
  };
  return {
    start: async (email) => (await ready()).start(email),
    resend: async () => (await ready()).resend(),
    verify: async (code) => (await ready()).verify(code),
  };
}

function sessionStateOf(session: { status: string } | null | undefined): ClerkSessionState {
  if (!session) return "none";
  return session.status === "pending" ? "pending" : "active";
}

/**
 * The email-code flow on Clerk's legacy sign-in and sign-up hooks (FRONTEND-MAP Q6: stay on them
 * until a separate migration with its own test pass). The returned object changes only when
 * `ready` does; the attempt in progress survives re-renders.
 */
export function useClerkEmailCodeFlow(): EmailCodeFlow {
  const signInState = useSignIn();
  const signUpState = useSignUp();
  const clerk = useClerk();

  const source: ClerkFlowSource | null =
    signInState.isLoaded && signUpState.isLoaded
      ? {
          signIn: signInState.signIn,
          signUp: signUpState.signUp,
          setActive: signInState.setActive,
          sessionState: () => sessionStateOf(clerk.session),
          endSession: () => clerk.signOut(noRedirect),
        }
      : null;

  // The flow reads the source when a step runs, so it always sees the latest Clerk resources.
  const sourceRef = useRef(source);
  useLayoutEffect(() => {
    sourceRef.current = source;
  });
  const [steps] = useState(() => lazyFlowSteps(() => sourceRef.current));

  const ready = source !== null;
  return useMemo(() => ({ ready, ...steps }), [ready, steps]);
}
