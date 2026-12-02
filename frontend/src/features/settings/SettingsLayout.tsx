import type { ReactNode } from "react";
import { LoadingLine } from "@/components/states/Stepper";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";

/**
 * The parts every Settings group is built from (`settings.html`: `.sg`, `.sg-sheet`, `.kv--act`,
 * `.sg-foot`). The page's rows differ from the system's KeyValueRow: every row keeps the same three
 * columns, so values line up whether or not a row has an action, and on phones a short value stays
 * on the key's line.
 */


/** The id of a group's heading, which names the group and anything inside it that the title labels. */
export const groupHeadingId = (groupId: string) => `${groupId}-heading`;

interface SettingsGroupProps {
  /** The section's id, also the base of its heading's id. */
  id: string;
  title: string;
  /** One sentence under the title in the margin. */
  note?: string;
  children: ReactNode;
}

/** A group: its title (and a note) in a 220px margin, its sheet beside it; one column on phones. */
export function SettingsGroup({ id, title, note, children }: SettingsGroupProps) {
  const headingId = groupHeadingId(id);
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn(
        "grid scroll-mt-[72px] grid-cols-[220px_minmax(0,760px)] gap-x-7 border-b border-border px-margin pb-6 pt-7 last:border-b-0",
        "tablet:max-lg:grid-cols-[180px_minmax(0,1fr)]",
        "max-tablet:grid-cols-[minmax(0,1fr)] max-tablet:gap-2.5 max-tablet:pb-[18px] max-tablet:pt-[22px]",
      )}
    >
      <div className="grid content-start gap-2 pt-1 max-tablet:gap-1 max-tablet:pt-0">
        <h2 id={headingId} className="text-title-3">
          {title}
        </h2>
        {note !== undefined && <p className="text-small text-muted-foreground">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A list of rows, opened by the 2px ink rule. */
export function SettingsSheet({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("border-t-2 border-t-ink", className)}>{children}</dl>;
}

/**
 * How a row sits on a phone. `stacked`: the key over the value, the action beside both. `short`: the
 * value on the key's line, at the right. `wide`: the key and the action on one line, the value under
 * them across the row. `notice`: no visible key; the value across the row, the action under it.
 */
type RowLayout = "stacked" | "short" | "wide" | "notice";

const LAYOUT: Record<RowLayout, { row: string; value: string; action: string }> = {
  stacked: { row: "max-tablet:[grid-template-areas:'k_a'_'v_a']", value: "", action: "" },
  short: {
    row: "max-tablet:min-h-12 max-tablet:py-2 max-tablet:[grid-template-areas:'k_v']",
    value: "max-tablet:justify-self-end max-tablet:text-right",
    action: "",
  },
  wide: { row: "max-tablet:[grid-template-areas:'k_a'_'v_v']", value: "", action: "" },
  notice: {
    row: "[grid-template-areas:'v_v_a'] max-tablet:[grid-template-areas:'v_v'_'a_a']",
    value: "",
    action: "max-tablet:justify-self-start max-tablet:pt-2",
  },
};

interface SettingsRowProps {
  /** The key. A `notice` row's key is read by screen readers only. */
  label: string;
  /** A 12px line under the key ("$5.00 per account, lifetime"). */
  note?: string;
  children: ReactNode;
  /** At the right: a button, or a status word. */
  action?: ReactNode;
  layout?: RowLayout;
  className?: string;
}

/** One row: key, value and an optional action, on a hairline (prototype `.kv--act`). */
export function SettingsRow({ label, note, children, action, layout = "stacked", className }: SettingsRowProps) {
  const parts = LAYOUT[layout];
  return (
    <div
      className={cn(
        "grid min-h-[52px] grid-cols-[180px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border py-2.5 [grid-template-areas:'k_v_a']",
        "tablet:max-lg:grid-cols-[150px_minmax(0,1fr)_auto]",
        "max-tablet:grid-cols-[minmax(0,1fr)_auto] max-tablet:gap-x-3 max-tablet:gap-y-0.5 max-tablet:py-3",
        parts.row,
        className,
      )}
    >
      <dt className={cn("grid gap-0.5 font-medium [grid-area:k]", layout === "notice" && "sr-only")}>
        {label}
        {note !== undefined && <span className="text-small font-normal text-muted-foreground">{note}</span>}
      </dt>
      <dd className={cn("min-w-0 [grid-area:v] [overflow-wrap:anywhere]", parts.value)}>{children}</dd>
      {action !== undefined && (
        <dd className={cn("flex items-center gap-2.5 justify-self-end [grid-area:a]", parts.action)}>{action}</dd>
      )}
    </div>
  );
}

/** The 12px sentence under a sheet. `subtle` for the sources line. */
export function SettingsFoot({ children, tone = "muted", id }: { children: ReactNode; tone?: "muted" | "subtle"; id?: string }) {
  return (
    <p id={id} className={cn("max-w-[72ch] pt-2.5 text-small", tone === "muted" ? "text-muted-foreground" : "text-subtle")}>
      {children}
    </p>
  );
}

/** Key and value widths of the still rows, so they read as a list and not as a pattern. */
const STILL_ROWS = [
  ["w-16", "w-[140px]"],
  ["w-12", "w-[190px]"],
  ["w-[72px]", "w-[110px]"],
] as const;

/** A group whose content is still loading: three still rows on the sheet, then what is loading. */
export function SettingsLoading({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="border-t-2 border-t-ink">
      <div aria-hidden="true">
        {STILL_ROWS.map(([key, value]) => (
          <div key={key} className="grid min-h-[52px] grid-cols-[180px_minmax(0,1fr)] items-center gap-x-4 border-b border-border max-tablet:grid-cols-2">
            <Skeleton className={key} />
            <Skeleton className={value} />
          </div>
        ))}
      </div>
      <LoadingLine className="min-h-10 border-b border-border px-3">{label}</LoadingLine>
    </div>
  );
}
