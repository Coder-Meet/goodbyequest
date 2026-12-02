/**
 * The thread id in `/app/chat/:threadId` (map 1.3: numeric). Null when the path has none;
 * "invalid" for anything that cannot be a thread id ("abc", "0", "1.5"), which is shown like a
 * thread that no longer exists (CH-04).
 */
export function parseThreadParam(param: string | undefined): number | "invalid" | null {
  if (param === undefined) return null;
  return /^[1-9]\d{0,14}$/.test(param) ? Number(param) : "invalid";
}
