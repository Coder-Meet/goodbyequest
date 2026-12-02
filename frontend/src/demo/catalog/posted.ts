import type { RawSection } from "../contract";
import { buildingName, extractBuilding } from "./campus";

/**
 * What a section looks like once UW has posted its rooms and instructors. Production had not posted
 * them for term 1271 when the fixtures were captured, so this table is invented: instructors come
 * from each course's own professor list, and the rooms that
 * fixtures/authed/schedule-synthetic-rooms-warnings-commutes.json uses are kept so that its tight
 * walks appear here too. Codes, days, times and dates stay as captured.
 */
interface PostedDetails {
  professor: string;
  location: string;
}

/** Keyed by class number, the only safe key. */
const POSTED_1271: Readonly<Record<number, PostedDetails>> = {
  // CS 341
  5607: { professor: "Trevor Brown", location: "MC 2065" },
  5845: { professor: "Trevor Brown", location: "MC 2065" },
  5891: { professor: "Armin Jamshidpey", location: "DC 1350" },
  5945: { professor: "Collin Roberts", location: "DC 1350" },
  5997: { professor: "TBA", location: "MC 4058" },
  5998: { professor: "TBA", location: "MC 4058" },
  5999: { professor: "TBA", location: "MC 4042" },
  6000: { professor: "TBA", location: "MC 4042" },
  5912: { professor: "Trevor Brown, Armin Jamshidpey", location: "STC 1012" },
  // CS 479
  6073: { professor: "Jeff Orchard", location: "E7 5343" },
  6237: { professor: "Ali Ayub", location: "RCH 101" },
  8503: { professor: "Ali Ayub", location: "QNC 1502" },
  6298: { professor: "TBA", location: "MC 2017" },
  // MATH 135
  5646: { professor: "Shane Bauman", location: "MC 4020" },
  5769: { professor: "Judith Koeller", location: "M3 1006" },
  6247: { professor: "TBA", location: "MC 4045" },
  6246: { professor: "TBA", location: "MC 4042" },
  5675: { professor: "Shane Bauman, Judith Koeller", location: "STC 1012" },
  6096: { professor: "Wentang Kuo", location: "ONLN ONLINE" },
  // ECON 101. LEC 002 sits in MC between Plan A's MATH 135 lecture and tutorial, both in MC: two
  // walks inside one building. Its two instructors make the longest instructor line in the demo.
  3104: { professor: "Mikal Skuterud", location: "STC 0050" },
  3105: { professor: "Lutz-Alexander Busch, Nafeez Fatima", location: "MC 2066" },
  3593: { professor: "Corey Van De Waal", location: "DC 1351" },
  3515: { professor: "Mikko Packalen", location: "ONLN ONLINE" },
  3850: { professor: "Ahmet Ozkardas", location: "ONLN ONLINE" },
  7622: { professor: "TBA", location: "STC 1012" },
  8462: { professor: "TBA", location: "M3 1006" },
};

/** The courses whose 1271 sections get posted details in the `posted` catalogue. */
export const POSTED_COURSES: ReadonlySet<string> = new Set(["CS 341", "CS 479", "ECON 101", "MATH 135"]);

/** A captured 1271 section with its room and instructor posted. Throws for a class number the table does not cover. */
export function postSection(section: RawSection): RawSection {
  const posted = POSTED_1271[section.id];
  if (posted === undefined) throw new Error(`No posted details for class ${section.id} (${section.course_id}).`);
  const building = extractBuilding(posted.location);
  return {
    ...section,
    professor: posted.professor,
    location: posted.location,
    building,
    building_name: building === null ? null : buildingName(building),
  };
}

/** Spring 2027, for the second term of the `posted` catalogue. Invented. */
const SPRING_2027 = { start: "2027-05-03", end: "2027-08-02" } as const;
const SPRING_2027_TEST_DAY = "2027-06-14";

/**
 * A Winter 2026 section from the earlier capture, moved to Spring 2027: same class, times and
 * people, new dates. A one-day section (a test) moves to a Monday, like its original.
 */
export function moveToSpring2027(section: RawSection): RawSection {
  const oneDay = section.date_start !== null && section.date_start === section.date_end;
  return {
    ...section,
    date_start: oneDay ? SPRING_2027_TEST_DAY : SPRING_2027.start,
    date_end: oneDay ? SPRING_2027_TEST_DAY : SPRING_2027.end,
  };
}
