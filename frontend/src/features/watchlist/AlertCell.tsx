import { BellIcon } from "@/components/common/icons";
import { ExternalLink } from "@/components/common/Links";
import { Button } from "@/components/ui/button";
import { links } from "@/content/links";
import { cn } from "@/lib/cn";
import { FULL_ONLY, OPEN_NOW } from "./copy";
import { type AlertControl, emailedWhen } from "./lib/alertControl";
import { area } from "./rowLayout";
import { useFocusInCell } from "./useFocusInCell";
import type { PendingEdit } from "./useWatchlistEdits";

interface AlertCellProps {
  control: AlertControl;
  /** "BET 210 LEC 081", for the controls' accessible names. */
  name: string;
  pending: PendingEdit | undefined;
  /** When the list was read, so an email from today prints its time and an older one its day. */
  asOf: Date;
  onToggle: (enabled: boolean) => void;
}

const Dot = () => (
  <span aria-hidden="true" className="text-subtle">
    ·
  </span>
);

function Emailed({ at, asOf }: { at: Date | null; asOf: Date }) {
  if (at === null) return <span>Emailed</span>;
  const when = emailedWhen(at, asOf);
  return (
    <span>
      Emailed{" "}
      <time dateTime={at.toISOString()} className={cn(when.preposition === "at" && "font-mono tabular")}>
        {when.text}
      </time>
    </span>
  );
}

/**
 * A row's alert, written out (DESIGN-SPEC e, Switch: "Notify me → Alert on · Turn off → Emailed
 * 12 Nov · Turn on again"; WL-12 to WL-15). The three states stay distinct, every row can turn its
 * alert off, and only a full section can be armed. While a change is on its way the cell is a
 * disabled "Turning on…", and the keyboard stays in the cell when it settles. The cell's own live
 * region, there from the start, says the change is on its way; the toast says how it went.
 */
export function AlertCell({ control, name, pending, asOf, onToggle }: AlertCellProps) {
  const switching = pending === "turningOn" || pending === "turningOff";
  const focus = useFocusInCell<HTMLDivElement>(switching);
  const toggle = (enabled: boolean) => {
    focus.arm();
    onToggle(enabled);
  };
  // While the row is being removed its alert cannot change.
  const removing = pending === "removing";

  return (
    <div
      ref={focus.ref}
      role="cell"
      className={cn(
        "flex min-w-0 items-center gap-1.5 whitespace-nowrap text-dense",
        // Under 1440px the column is narrower (watchlist.css): a control's two parts may take two lines.
        "max-2xl:flex-wrap max-2xl:gap-y-0",
        "max-tablet:min-h-11 max-tablet:whitespace-normal",
        area.alert,
      )}
    >
      <span aria-live="polite" className="sr-only">
        {switching && `${pending === "turningOn" ? "Turning on" : "Turning off"} the alert for ${name}…`}
      </span>
      {switching ? (
        <Button variant="secondary" size="sm" pending>
          {pending === "turningOn" ? "Turning on…" : "Turning off…"}
          <span className="sr-only"> the alert for {name}</span>
        </Button>
      ) : (
        <AlertControlView control={control} name={name} disabled={removing} asOf={asOf} onToggle={toggle} />
      )}
    </div>
  );
}

interface AlertControlViewProps {
  control: AlertControl;
  name: string;
  disabled: boolean;
  asOf: Date;
  onToggle: (enabled: boolean) => void;
}

function AlertControlView({ control, name, disabled, asOf, onToggle }: AlertControlViewProps) {
  switch (control.kind) {
    case "notify":
      return (
        <Button variant="secondary" size="sm" disabled={disabled} aria-label={`Notify me when a seat opens in ${name}`} onClick={() => onToggle(true)}>
          <BellIcon />
          Notify me
        </Button>
      );
    case "on":
      return (
        <span className={control.openNow ? "grid gap-0.5" : "inline-flex items-center"}>
          <span className="inline-flex items-center gap-1.5">
            <span className="font-semibold">Alert on</span>
            <Dot />
            <Button variant="link" disabled={disabled} aria-label={`Turn off the alert for ${name}`} onClick={() => onToggle(false)} className="text-dense">
              Turn off
            </Button>
          </span>
          {control.openNow && <span className="whitespace-normal text-small text-muted-foreground">{OPEN_NOW}</span>}
        </span>
      );
    case "emailed":
      return (
        <>
          <Emailed at={control.at} asOf={asOf} />
          {control.rearm && (
            <>
              <Dot />
              <Button
                variant="link"
                disabled={disabled}
                aria-label={`Turn on again: the alert for ${name}`}
                onClick={() => onToggle(true)}
                className="text-dense"
              >
                Turn on again
              </Button>
            </>
          )}
        </>
      );
    case "opened":
      return (
        <>
          <Emailed at={control.at} asOf={asOf} />
          <Dot />
          <ExternalLink href={links.quest} className="text-dense text-foreground">
            Open Quest
          </ExternalLink>
        </>
      );
    case "fullOnly":
      return <span className="text-subtle">{FULL_ONLY}</span>;
  }
}
