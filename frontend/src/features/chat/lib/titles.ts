import type { Weekday } from "@/domain/dayPattern";
import { formatDate, formatDays } from "@/lib/format";

/** A new thread is titled with this much of its first message (CH-11). */
export const TITLE_LENGTH = 40;

/** What the backend calls a thread nobody titled; the app shows it as "Chat from <date>". */
const SERVER_DEFAULT_TITLE = "New Chat";

const WEEK: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** "Mon 16 Nov": the day a conversation or a run of messages happened on. */
export function formatDayDate(date: Date): string {
  const weekday = WEEK[date.getDay()];
  const dayMonth = formatDate(date, "dayMonth");
  return weekday === undefined ? dayMonth : `${formatDays([weekday])} ${dayMonth}`;
}

/**
 * The title a new thread is created with (CH-11, CH-12): the first 40 characters of the first
 * message on one line, ending in "…" only when it was cut. A message with only files is titled by
 * its first file ("Attachment: degree-audit.pdf").
 */
export function newThreadTitle(text: string, attachmentNames: readonly string[]): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") {
    const first = attachmentNames[0];
    return first === undefined ? SERVER_DEFAULT_TITLE : `Attachment: ${first}`;
  }
  if (line.length <= TITLE_LENGTH) return line;
  return `${line.slice(0, TITLE_LENGTH).trimEnd()}…`;
}

interface Titled {
  title: string | null;
  createdAt: Date | null;
}

/**
 * How a thread is named on screen (CH-27): its title, with the three dots older clients appended
 * written as one ellipsis; a thread without a title (or with the server's default) is "Chat from
 * 17 Nov", or "Untitled chat" when even its date is unknown.
 */
export function displayTitle({ title, createdAt }: Titled): string {
  const trimmed = title?.trim() ?? "";
  if (trimmed !== "" && trimmed !== SERVER_DEFAULT_TITLE) return trimmed.replace(/\s*\.\.\.$/, "…");
  return createdAt === null ? "Untitled chat" : `Chat from ${formatDate(createdAt, "dayMonth")}`;
}

/** The title search of the chat list (CH-26): case-insensitive, on the title as shown. Blank matches all. */
export function matchesSearch(title: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle === "" || title.toLowerCase().includes(needle);
}
