/** Trimmed text, or null when there is nothing left. The backend sends both null and "" for "none". */
export function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** A person's name, or null for the placeholders the data uses: empty, "TBA" and "Unknown". */
export function personName(value: string | null | undefined): string | null {
  const name = blankToNull(value);
  return name === null || isPlaceholderName(name) ? null : name;
}

/** True for "TBA" and "Unknown" (a real row in the professors table), which name nobody. */
export function isPlaceholderName(name: string): boolean {
  return /^(tba|unknown)$/i.test(name.trim());
}
