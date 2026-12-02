/**
 * The sign-in page's input rules. Only addresses at exactly @uwaterloo.ca can sign in (AU-04, AU-07);
 * the local-part rule is the old page's, so every address that worked before still works.
 */

const UW_DOMAIN = "uwaterloo.ca";
/** The longest address RFC 5321 allows. */
const MAX_EMAIL_LENGTH = 254;
/** Starts and ends with a letter or digit, with letters, digits and . _ % + - between. */
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?$/;

/** How many digits a sign-in code has. */
export const CODE_LENGTH = 6;

/**
 * `malformed`: not an email address at all ("Please enter a valid email address."). `notUw`: an
 * address, but not at @uwaterloo.ca ("Only @uwaterloo.ca email addresses are allowed.").
 */
export type EmailProblem = "malformed" | "notUw";

/** The address as it is sent and shown: trimmed and lower-cased (AU-08). */
export function normaliseEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * What stops this address from signing in, or null when nothing does. A value without "@" is
 * malformed; with one, any domain other than exactly uwaterloo.ca (subdomains included) is not UW.
 * A UW address whose local part breaks the rule, or that is too long, is malformed.
 */
export function emailProblem(raw: string): EmailProblem | null {
  const parts = normaliseEmail(raw).split("@");
  if (parts.length < 2) return "malformed";
  const [local = "", domain, ...rest] = parts;
  if (rest.length > 0) return "malformed";
  if (domain !== UW_DOMAIN) return "notUw";
  const tooLong = local.length + 1 + UW_DOMAIN.length > MAX_EMAIL_LENGTH;
  if (tooLong || local.includes("..") || !LOCAL_PART.test(local)) return "malformed";
  return null;
}

/**
 * The code as it may be typed or pasted: digits only, at most six. Non-digits go first, so a pasted
 * "123 456" or "123-456" becomes "123456" rather than being cut to "123 45" (AU-12, AU-13, BUG-25).
 */
export function codeDigits(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
}
