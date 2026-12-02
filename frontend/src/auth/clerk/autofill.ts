/** The last name the sign-up auto-fill gives Clerk when it insists on one. It is not a name. */
export const AUTOFILL_LAST_NAME = ".";

/** The part of an address before the "@" (the whole value if it has none). */
export function localPartOf(email: string): string {
  const at = email.indexOf("@");
  return at === -1 ? email : email.slice(0, at);
}
