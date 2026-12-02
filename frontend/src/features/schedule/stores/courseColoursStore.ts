import { z } from "zod";
import { useStore } from "zustand";
import { createUserStore } from "@/stores/createUserStore";
import { importLegacyCourseColors } from "@/stores/legacyScheduleMigration";
import type { StoredColours } from "../lib/colours";

/**
 * Each course's colour, chosen or first given, by course code (`gq:<user>:course-colors`, map 5.6):
 * the same colour on every schedule and visit (SC-38). Kept at sign-out, as the map says: harmless,
 * and annoying to lose.
 */
interface CourseColoursState {
  colours: Record<string, number>;
}

const MAX_COURSE_ID_LENGTH = 64;

const stateSchema: z.ZodType<CourseColoursState, z.ZodTypeDef, unknown> = z.object({
  colours: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((entries) =>
      Object.fromEntries(
        Object.entries(entries).filter(
          (entry): entry is [string, number] =>
            entry[0].length <= MAX_COURSE_ID_LENGTH && typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] >= 0 && entry[1] <= 7,
        ),
      ),
    ),
});

export const courseColoursStore = createUserStore<CourseColoursState>("course-colors", {
  version: 1,
  schema: stateSchema,
  initialState: { colours: {} },
  keepOnSignOut: true,
  // The old app's `cm-course-colors` ({ "CS 135": 3 }): the first student after the upgrade keeps them.
  importLegacy: () => {
    const colours = importLegacyCourseColors();
    return colours === null ? undefined : { colours };
  },
});

export function useStoredColours(): StoredColours {
  return useStore(courseColoursStore, (state) => state.colours);
}

/** Remembers colours: the student's pick, or the first colour a new course was given. */
export function saveColours(colours: Readonly<Record<string, number>>): void {
  if (Object.keys(colours).length === 0) return;
  courseColoursStore.setState((state) => ({ colours: { ...state.colours, ...colours } }));
}
