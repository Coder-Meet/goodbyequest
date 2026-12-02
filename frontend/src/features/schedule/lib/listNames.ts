/** "LEC 001", "LEC 001 and LEC 003", "LEC 001, LEC 002 and LEC 003". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

const SMALL_NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"] as const;

/** Small counts in words, as sentences print them ("two CS 341 lectures"); 10 and up in figures. */
export const countWord = (count: number) => SMALL_NUMBERS[count] ?? String(count);
