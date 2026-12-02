/** The alerts that are on in one term, named as sentences name sections ("BET 210 LEC 081"). */
interface ArmedInTerm {
  termLabel: string;
  names: readonly string[];
}

const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"] as const;

/** A count that opens a sentence: "Two", or digits from 10. */
function countWord(count: number): string {
  return COUNT_WORDS[count] ?? String(count);
}

/** "A", "A and B", "A, B and C". */
export function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.slice(-1).join("")}`;
}

export function armedCount(terms: readonly ArmedInTerm[]): number {
  return terms.reduce((sum, term) => sum + term.names.length, 0);
}

/**
 * Which alerts are on, for the unsubscribe prompt (WL-21): every term's, because the alert emails
 * come from every term the student set one in, not only the one on screen (map 7.1, X3).
 * "Two alerts are on in Winter 2027: BET 210 LEC 081 and MATH 135 LEC 081."
 */
export function armedSentence(terms: readonly ArmedInTerm[]): string {
  const withAlerts = terms.filter((term) => term.names.length > 0);
  const count = armedCount(withAlerts);
  if (count === 0) return "None of your alerts are on, so no more alert emails will come.";
  const subject = `${countWord(count)} ${count === 1 ? "alert is" : "alerts are"} on`;
  const [only] = withAlerts;
  if (withAlerts.length === 1 && only !== undefined) return `${subject} in ${only.termLabel}: ${joinList(only.names)}.`;
  return `${subject}: ${withAlerts.map((term) => `${joinList(term.names)} in ${term.termLabel}`).join("; ")}.`;
}

/** The prompt's action: "Turn off the alert", "Turn off 2 alerts". */
export function turnOffLabel(count: number): string {
  return count === 1 ? "Turn off the alert" : `Turn off ${count} alerts`;
}
