import { type ReactNode, useId, useState } from "react";
import { type Term, userMessage } from "@/api";
import { LoadingLine } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { sectionName } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { CodeText } from "@/lib/codeText";
import { notify } from "@/lib/notify";
import { turnedOffToast, turnOffFailedToast, UNSUBSCRIBE_FROM, UNSUBSCRIBE_KEEPS, UNSUBSCRIBE_TITLE } from "./copy";
import { armedCount, armedSentence, turnOffLabel } from "./lib/unsubscribe";
import { type TermAlerts, useAlertsInEveryTerm } from "./useAlertsInEveryTerm";
import type { WatchlistEdits } from "./useWatchlistEdits";

interface UnsubscribePromptProps {
  /** Every posted term: alerts come from all of them. */
  terms: readonly Term[];
  setAlert: WatchlistEdits["setAlert"];
  /** The prompt is done with: answered, or turned down. */
  onClose: () => void;
}

/**
 * What the "Unsubscribe" link in an alert email opens (`?unsubscribe=true`; WL-21, BUG-49): which
 * alerts are on, in every term, and one button that turns them all off. The sections stay on the
 * list. "Keep them" leaves everything as it is.
 */
export function UnsubscribePrompt({ terms, setAlert, onClose }: UnsubscribePromptProps) {
  const headingId = useId();
  const alerts = useAlertsInEveryTerm(terms);
  const [turningOff, setTurningOff] = useState(false);

  const turnOffAll = async (armed: readonly TermAlerts[]) => {
    const targets = armed.flatMap(({ term, armed: items }) => items.map((item) => ({ item, termCode: term.code })));
    setTurningOff(true);
    const outcomes = await Promise.allSettled(targets.map(({ item, termCode }) => setAlert(item, false, termCode)));
    setTurningOff(false);
    // Not sent counts as still on: a row whose own change was on its way was left to that change.
    const sent = (index: number) => {
      const outcome = outcomes[index];
      return outcome?.status === "fulfilled" && outcome.value;
    };
    const stillOn = targets.filter((_, index) => !sent(index)).map(({ item }) => sectionName(item.section));
    if (stillOn.length === 0) {
      notify.success(turnedOffToast(targets.length));
      onClose();
    } else {
      notify.error(turnOffFailedToast(stillOn, targets.length));
    }
  };

  const keep = (
    <Button variant="secondary" disabled={turningOff} onClick={onClose}>
      Keep them
    </Button>
  );

  let body: ReactNode;
  let actions: ReactNode;
  if (alerts.status === "loading") {
    body = <LoadingLine>Checking which alerts are on…</LoadingLine>;
    actions = keep;
  } else if (alerts.status === "error") {
    body = <p className="text-small text-muted-foreground">Couldn’t check which alerts are on. {userMessage(alerts.error)}</p>;
    actions = (
      <>
        <Button variant="secondary" pending={alerts.retrying} onClick={alerts.retry}>
          Retry
        </Button>
        {keep}
      </>
    );
  } else {
    const named = alerts.terms.map(({ term, armed }) => ({ termLabel: term.label, names: armed.map((item) => sectionName(item.section)) }));
    const count = armedCount(named);
    body = (
      <p className="text-small text-muted-foreground">
        <CodeText text={`${UNSUBSCRIBE_FROM} ${armedSentence(named)}${count > 0 ? ` ${UNSUBSCRIBE_KEEPS}` : ""}`} />
      </p>
    );
    actions =
      count === 0 ? (
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      ) : (
        <>
          <Button pending={turningOff} onClick={() => void turnOffAll(alerts.terms)}>
            {turningOff ? "Turning off…" : turnOffLabel(count)}
          </Button>
          {keep}
        </>
      );
  }

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "mb-6 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-8 gap-y-4 border-b border-t-2 border-b-border border-t-ink bg-card p-4",
        "max-tablet:order-3 max-tablet:mb-4 max-tablet:grid-cols-1",
      )}
    >
      <div className="grid max-w-[64ch] gap-1.5">
        <h2 id={headingId} className="text-title-3">
          {UNSUBSCRIBE_TITLE}
        </h2>
        {body}
      </div>
      <div className="flex gap-2 max-tablet:flex-wrap max-tablet:[&>*]:flex-1">{actions}</div>
    </section>
  );
}
