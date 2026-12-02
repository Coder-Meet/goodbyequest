/**
 * The slice of the backend's campus graph (coursematch/database/campus_graph.py) that the demo
 * rooms use. Walking times are the backend's own values (walking_times.json, minutes, one decimal).
 */

const BUILDING_NAMES: Readonly<Record<string, string>> = {
  DC: "William G. Davis Computer Research Centre",
  E7: "Engineering 7",
  M3: "Mathematics 3",
  MC: "Mathematics & Computer Building",
  QNC: "Mike & Ophelia Lazaridis Quantum-Nano Centre",
  RCH: "J.R. Coutts Engineering Lecture Hall",
  STC: "Science Teaching Complex",
};

/** Each pair once, alphabetically. */
const WALKING_MINUTES: Readonly<Record<string, number>> = {
  "DC|E7": 5.7,
  "DC|M3": 5.1,
  "DC|MC": 4.1,
  "DC|QNC": 6.1,
  "DC|RCH": 8.1,
  "DC|STC": 5.8,
  "E7|M3": 7.2,
  "E7|MC": 6.2,
  "E7|QNC": 10.9,
  "E7|RCH": 8.9,
  "E7|STC": 9.8,
  "M3|MC": 0.9,
  "M3|QNC": 6.2,
  "M3|RCH": 12.1,
  "M3|STC": 6.7,
  "MC|QNC": 6.0,
  "MC|RCH": 11.1,
  "MC|STC": 6.5,
  "QNC|RCH": 7.3,
  "QNC|STC": 2.0,
  "RCH|STC": 5.3,
};

/** The backend's `_BLDG_RE`. "UW U" and "ONLN ONLINE" have no building; "TBA" does (a quirk kept on purpose). */
const BUILDING_PATTERN = /^([A-Z]{1,5}[0-9]?)(?:\s+\d|$)/;

/** "MC 4058" -> "MC". */
export function extractBuilding(room: string | null): string | null {
  if (room === null || room === "") return null;
  return BUILDING_PATTERN.exec(room.toUpperCase().trim())?.[1] ?? null;
}

/** The building's name, or the code itself when the backend does not know it. */
export function buildingName(code: string): string {
  return BUILDING_NAMES[code.toUpperCase()] ?? code;
}

/** Minutes between two buildings, or null when the graph has no entry for the pair. */
export function walkingMinutes(from: string, to: string): number | null {
  const a = from.toUpperCase();
  const b = to.toUpperCase();
  if (a === b) return 0;
  return WALKING_MINUTES[a < b ? `${a}|${b}` : `${b}|${a}`] ?? null;
}
