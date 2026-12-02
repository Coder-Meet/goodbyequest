import { limits } from "@/content/limits";
import { cn } from "@/lib/cn";

/** Above this many characters the counter turns to caution (CH-06, AI-04). */
const CAUTION_CHARS = 1500;

/**
 * - `limit`: the box is full and takes no more typing;
 * - `over`: longer than a message can be, which only a restored message plus newer typing can be.
 */
export type CharCountLevel = "plain" | "caution" | "limit" | "over";

export function charCountLevel(length: number, max: number = limits.messageChars): CharCountLevel {
  if (length > max) return "over";
  if (length === max) return "limit";
  return length > CAUTION_CHARS ? "caution" : "plain";
}

const TONE: Record<CharCountLevel, string> = {
  plain: "",
  caution: "text-warning",
  limit: "text-destructive",
  over: "text-destructive",
};

/**
 * "69 / 2000" in mono after the composer's note, once anything is typed (CH-06, AI-04): caution
 * above 1,500 characters, and the error colour at the limit, where the box stops taking more.
 */
export function CharCounter({ length, max = limits.messageChars, className }: { length: number; max?: number; className?: string }) {
  const level = charCountLevel(length, max);
  return (
    <span data-level={level} className={cn("whitespace-nowrap font-mono tabular", TONE[level], className)}>
      {length} / {max}
      {level === "limit" && <span className="sr-only"> characters, the most a message can hold</span>}
      {level === "over" && <span className="sr-only"> characters, {length - max} more than a message can hold</span>}
    </span>
  );
}
