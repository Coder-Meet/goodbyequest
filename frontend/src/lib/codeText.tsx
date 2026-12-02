import { Fragment } from "react";

/**
 * A course code with an optional section: "CS 341", "MATH 135", "ECE 457C", "CS 479 LEC 003".
 * The subject is two to six capitals, the number three digits and an optional letter.
 */
const CODE = /\b[A-Z]{2,6} \d{3}[A-Z]?(?: [A-Z]{3} \d{3})?\b/g;

const escapeForPattern = (literal: string) => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Course codes, plus the given literals (longest first, so "13:00–14:20" wins over "13:00"). */
function codePattern(literals: readonly string[]): RegExp {
  const extra = literals.filter((literal) => literal !== "").sort((a, b) => b.length - a.length);
  return extra.length === 0 ? CODE : new RegExp(`${CODE.source}|${extra.map(escapeForPattern).join("|")}`, "g");
}

/**
 * Splits a sentence into plain text and the codes inside it, in order. Course codes are found by
 * themselves; other codes the sentence carries (a class number "4904", a time "13:00–14:20") are
 * passed in, because a bare number cannot be told from an ordinary one.
 */
export function splitCodes(text: string, literals: readonly string[] = []): { text: string; isCode: boolean }[] {
  const parts: { text: string; isCode: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(codePattern(literals))) {
    const start = match.index;
    if (start > last) parts.push({ text: text.slice(last, start), isCode: false });
    parts.push({ text: match[0], isCode: true });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), isCode: false });
  return parts;
}

/**
 * A sentence with every code in it set in mono and kept on one line (DESIGN-SPEC d.1: "codes are
 * always mono", in sentences and toasts too). `codes` names the ones that are not course codes.
 */
export function CodeText({ text, codes }: { text: string; codes?: readonly string[] }) {
  return (
    <>
      {splitCodes(text, codes).map((part, index) =>
        part.isCode ? (
          <span key={index} className="cx">
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
