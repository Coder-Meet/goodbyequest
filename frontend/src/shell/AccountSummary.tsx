import type { AuthUser } from "@/auth/types";
import { accountLabelOf } from "./identity";

/** Who is signed in (SH-09): the address at 13px, cut with an ellipsis when long (DESIGN-SPEC e, the user block). */
export function AccountSummary({ user }: { user: AuthUser }) {
  return <span className="block truncate text-dense">{accountLabelOf(user)}</span>;
}

/** The same, for a rail that shows icons only: out of sight, still read out. */
export function HiddenAccountSummary({ user }: { user: AuthUser }) {
  return <p className="sr-only">Signed in as {accountLabelOf(user)}</p>;
}
