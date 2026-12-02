import type { Section } from "@/domain/section";

/** One printed piece of the room and instructor cell; `posted: false` prints in the subtle ink. */
export interface WherePart {
  text: string;
  posted: boolean;
}

/**
 * The room and instructor cell (DESIGN-SPEC e, Section row): "Not posted" once when neither is
 * posted (the normal case for Winter 2027, whose rooms are all "UW U"), otherwise the room (with the
 * building's name when known) and the instructor, each with its own "TBA". An online section names
 * no room: its days cell already says Online, or this cell does when it also has class times.
 */
export function whereAndWho(section: Pick<Section, "location" | "instructor" | "meeting">): WherePart[] {
  const instructor: WherePart =
    section.instructor === null ? { text: "Instructor TBA", posted: false } : { text: section.instructor, posted: true };
  const { location } = section;
  switch (location.kind) {
    case "online":
      return section.meeting === "online" ? [instructor] : [{ text: "Online", posted: true }, instructor];
    case "tba":
      return section.instructor === null ? [{ text: "Not posted", posted: false }] : [{ text: "Room TBA", posted: false }, instructor];
    case "room": {
      const room = location.buildingName === undefined ? location.text : `${location.text} (${location.buildingName})`;
      return [{ text: room, posted: true }, instructor];
    }
  }
}

/** True when the cell has nothing posted at all: phones leave it out and say so once under the table. */
export function nothingPosted(parts: readonly WherePart[]): boolean {
  return parts.every((part) => !part.posted);
}
