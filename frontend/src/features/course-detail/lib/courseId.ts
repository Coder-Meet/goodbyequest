/** A subject and a catalogue number written together, as people often type them: "cs135", "ECE457C". */
const JOINED_CODE = /^([A-Z]{2,6})(\d{3}[A-Z]?)$/;

/**
 * The course code a page's address names, written as UW writes it: "cs 135", " CS  135 " and "cs135"
 * all name "CS 135". Null when the address names nothing, so the page can say "not found" without
 * asking the server. The router has already decoded the parameter once; it is never decoded again,
 * so a code holding "%" stays a code (CD-26).
 */
export function courseIdFromParam(param: string | undefined): string | null {
  const text = (param ?? "").trim().replace(/\s+/g, " ").toUpperCase();
  if (text === "") return null;
  const joined = JOINED_CODE.exec(text);
  if (joined === null) return text;
  const [, subject = "", number = ""] = joined;
  return `${subject} ${number}`;
}
