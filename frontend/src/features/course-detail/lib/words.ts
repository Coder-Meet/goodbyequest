const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"] as const;

/** A small count as a word, as the copy deck writes it ("the first eight"); larger ones as figures. */
export function countWord(count: number): string {
  return WORDS[count] ?? String(count);
}
