import { createContext, type ReactNode, useContext } from "react";
import type { EmailCodeFlow } from "./flow";

const EmailCodeFlowContext = createContext<EmailCodeFlow | null>(null);

/**
 * Publishes the sign-in flow. Each auth provider renders it with its own implementation (Clerk's
 * in a live build, the fake in demo builds and tests), so the sign-in page never knows which.
 */
export function EmailCodeFlowProvider({ value, children }: { value: EmailCodeFlow; children: ReactNode }) {
  return <EmailCodeFlowContext.Provider value={value}>{children}</EmailCodeFlowContext.Provider>;
}

/** The sign-in flow. Throws outside a provider that publishes one, which is a wiring mistake. */
export function useEmailCodeFlow(): EmailCodeFlow {
  const flow = useContext(EmailCodeFlowContext);
  if (flow === null) throw new Error("useEmailCodeFlow() needs an auth provider that publishes an EmailCodeFlow.");
  return flow;
}
