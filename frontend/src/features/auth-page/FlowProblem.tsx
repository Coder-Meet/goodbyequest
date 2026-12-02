import { Fragment } from "react";
import { linkClassName } from "@/components/common/Links";
import { StatusMark } from "@/components/common/StatusBadge";
import { contactMailto, links } from "@/content/links";

/** The sentence with the contact address, wherever it appears, as a mailto link. */
function withContactLink(sentence: string) {
  return sentence.split(links.contactEmail).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <a href={contactMailto()} className={linkClassName}>
          {links.contactEmail}
        </a>
      )}
      {part}
    </Fragment>
  ));
}

/**
 * Why the sign-in service could not go on (the prototype's `.ss-err`, state `cant-send`): a Full
 * mark and the sentence on a card under the 2px ink rule, announced as an alert.
 */
export function FlowProblem({ id, message, after }: { id: string; message: string; after?: string }) {
  return (
    <div id={id} role="alert" className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-1 border-t-2 border-foreground bg-card px-3.5 py-3">
      <StatusMark tone="full" className="self-center" />
      <p>
        {withContactLink(message)}
        {after !== undefined && ` ${after}`}
      </p>
    </div>
  );
}
