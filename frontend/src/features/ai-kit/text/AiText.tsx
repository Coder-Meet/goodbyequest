import { Fragment } from "react";
import { splitAiCodes } from "./aiCodes";

/**
 * A sentence with its codes in mono (spec d.1): course and section codes, times, class numbers.
 * For the kit's own sentences about proposals, which name sections the way the AI does.
 */
export function AiText({ text }: { text: string }) {
  return (
    <>
      {splitAiCodes(text).map((part, index) =>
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
