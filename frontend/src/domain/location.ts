import { blankToNull } from "./text";

export type SectionLocation =
  | {
      kind: "room";
      /** Building and room without the campus prefix, for example "MC 4020". */
      text: string;
      /** Building code, when the backend recognised one. */
      building?: string;
      buildingName?: string;
    }
  | { kind: "online" }
  /** No room posted yet. */
  | { kind: "tba" };

const ONLINE = /\bonl(n|ine)\b/i;
/** The campus the UW feed puts in front of a room: "UW MC 4020", and in older rows "U MC 4020". */
const CAMPUS_PREFIX = /^(uw|u)\s+/i;
/** What is left of "UW U" and friends once the campus prefix is gone: a campus and no room. */
const NO_ROOM = /^(u|uw|tba)$/i;

/**
 * Turns the raw location into what a student needs to know. The UW feed writes "UW MC 4020" for
 * a room, "UW U" for "on campus, room not posted" and "ONLN ONLINE" for an online section.
 */
export function cleanLocation(
  location: string | null | undefined,
  building?: string | null,
  buildingName?: string | null,
): SectionLocation {
  const raw = blankToNull(location)?.replace(/\s+/g, " ") ?? "";
  if (ONLINE.test(raw)) return { kind: "online" };

  const text = raw.replace(CAMPUS_PREFIX, "");
  if (text === "" || NO_ROOM.test(text)) return { kind: "tba" };

  const room: SectionLocation = { kind: "room", text };
  const buildingCode = blankToNull(building);
  const name = blankToNull(buildingName);
  if (buildingCode !== null) room.building = buildingCode;
  if (name !== null) room.buildingName = name;
  return room;
}
