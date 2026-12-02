import type { Section } from "@/domain/section";

/**
 * The room and the instructor, printed after a row's meeting time (watchlist.html, WL-09): "Room,
 * instructor TBA" when neither is posted (the normal Winter 2027 case: every room is "UW U"), just
 * the instructor after an online section's "Online", otherwise each with its own TBA. Never a blank
 * or a guess.
 */
export function placeAndPerson(section: Pick<Section, "location" | "instructor" | "meeting">): string {
  const person = section.instructor ?? "Instructor TBA";
  switch (section.location.kind) {
    case "online":
      return section.meeting === "online" ? person : `Online · ${person}`;
    case "tba":
      return section.instructor === null ? "Room, instructor TBA" : `Room TBA · ${section.instructor}`;
    case "room":
      return `${section.location.text} · ${person}`;
  }
}
