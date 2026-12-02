/**
 * Finds the codes in the AI's prose so they can be set in mono (DESIGN-SPEC d.1: "codes are always
 * mono", in sentences too). The AI writes codes the way UW does, so they can be found by shape:
 *
 * - a course code, with or without its section: "CS 341", "ECE 457C", "CS 479 LEC 003";
 * - a section on its own: "LEC 001", "TUT 101";
 * - a time or a time range: "13:00", "13:00–14:20", "10:00-11:20";
 * - a class number after the word "class": the "5891" in "class 5891" (a bare number could be anything);
 * - a machine name in snake case: a backend code such as "term_mismatch", a tool's name.
 */

const SECTION_KINDS = "LEC|TUT|LAB|SEM|TST|PRJ|CLN|STU|ESS|FLD|ORL|RDG|WRK|WSP|DIS|EXT";
const COURSE = `\\b[A-Z]{2,6} \\d{3}[A-Z]?(?: (?:${SECTION_KINDS}) \\d{3})?\\b`;
const SECTION = `\\b(?:${SECTION_KINDS}) \\d{3}\\b`;
const TIME = "\\b\\d{1,2}:\\d{2}(?:\\s?[–-]\\s?\\d{1,2}:\\d{2})?\\b";
const CLASS_NUMBER = "\\bclass (\\d{4,5})\\b";
const MACHINE_NAME = "\\b[a-z]+(?:_[a-z]+)+\\b";

const CODES = new RegExp(`(${COURSE}|${SECTION}|${TIME}|${MACHINE_NAME})|${CLASS_NUMBER}`, "g");

interface TextPart {
  text: string;
  isCode: boolean;
}

/** The text in order, cut into plain parts and codes. Joining the parts gives the text back. */
export function splitAiCodes(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  const push = (from: number, to: number, isCode: boolean) => {
    if (to > from) parts.push({ text: text.slice(from, to), isCode });
  };
  for (const match of text.matchAll(CODES)) {
    const whole = match[0];
    const classNumber = match[2];
    // For "class 5891" only the number is a code; the word stays in the sentence's face.
    const start = classNumber === undefined ? match.index : match.index + whole.length - classNumber.length;
    push(last, start, false);
    push(start, match.index + whole.length, true);
    last = match.index + whole.length;
  }
  push(last, text.length, false);
  return parts;
}
