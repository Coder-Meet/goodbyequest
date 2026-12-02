/**
 * A 12px line that prints codes (the prototype's `.line12`; spec m.11 "`.cx` inside 12px text"):
 * its `.cx` codes are set at 12px, not at the 0.93em that would print them at 11.16px, under the
 * type floor.
 */
export const smallLine = "text-small [&_.cx]:text-small";
