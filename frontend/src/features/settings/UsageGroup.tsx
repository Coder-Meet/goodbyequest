import type { ReactElement } from "react";
import { useUsage } from "@/api";
import type { Usage, UsedOfLimit } from "@/domain";
import { linkClassName } from "@/components/common/Links";
import { StatusBadge } from "@/components/common/StatusBadge";
import { ErrorState } from "@/components/states/ErrorState";
import { QueryBoundary } from "@/components/states/QueryBoundary";
import { Button } from "@/components/ui/button";
import { contactMailto, links } from "@/content/links";
import { cn } from "@/lib/cn";
import { formatCount, pluralize } from "@/lib/format";
import { type Budget, formatUsd, shareOf, toBudget } from "./lib/budget";
import { SettingsFoot, SettingsGroup, SettingsLoading, SettingsRow, SettingsSheet } from "./SettingsLayout";
import { UsageMeter, type UsageMeterTone } from "./UsageMeter";

/** The mail subject for asking about the limit (ST-07). */
const LIMIT_MAIL_SUBJECT = "Usage Limit Increase";

const METER_TONE: Record<Budget["level"], UsageMeterTone> = { normal: "ink", caution: "ink", high: "caution", reached: "reached" };

const Figure = ({ children, className }: { children: string; className?: string }) => (
  <span className={cn("font-mono text-data tabular", className)}>{children}</span>
);

const Muted = ({ children }: { children: string }) => <span className="text-muted-foreground">{children}</span>;

/** A separator between figures; screen readers hear the figures and words alone. */
const Dot = () => (
  <span aria-hidden="true" className="text-subtle">
    ·
  </span>
);

/** The words beside the meter while the budget is plain: only when the figure alone would mislead. */
function underMeterNote(budget: Budget): string | null {
  if (budget.level !== "normal") return null;
  if (budget.spentUnderACent) return "Less than a cent so far.";
  if (budget.spentCents === 0) return "Nothing spent yet.";
  return null;
}

/**
 * The level in words, at the right of the budget row (G-22: never colour alone). A plain budget has
 * none, and then the row has no action cell at all.
 */
function budgetStatus(level: Budget["level"]): ReactElement | undefined {
  switch (level) {
    case "normal":
      return undefined;
    case "caution":
      return <span className="text-small text-muted-foreground">Over half used</span>;
    case "high":
      return <StatusBadge tone="nearlyFull">Nearly used up</StatusBadge>;
    case "reached":
      return <StatusBadge tone="full">Limit reached</StatusBadge>;
  }
}

/** Over 80% and at the limit: what that means, what keeps working, and who to write to (ST-07, ST-08). */
function BudgetNotice({ budget }: { budget: Budget }) {
  const reached = budget.level === "reached";
  const left = budget.leftCents === 0 ? "Less than a cent" : formatUsd(budget.leftCents);
  return (
    <SettingsRow
      label="About the budget"
      layout="notice"
      className={cn(
        "bg-card px-3",
        reached ? "shadow-[inset_3px_0_0_hsl(var(--destructive-mark))]" : "shadow-[inset_3px_0_0_hsl(var(--warning-mark))]",
      )}
      action={
        <Button asChild variant="secondary" size="sm">
          <a href={contactMailto(LIMIT_MAIL_SUBJECT)}>Contact us</a>
        </Button>
      }
    >
      <span className="block max-w-[62ch]">
        {reached ? (
          <>
            <strong className="font-semibold">You’ve reached the AI usage limit.</strong> AI Chat and Schedule AI can’t answer on this
            account any more. Courses, schedules and the watchlist don’t use the budget and keep working.
          </>
        ) : (
          <>
            <strong className="font-semibold">
              {left} left of your {formatUsd(budget.limitCents)}.
            </strong>{" "}
            When it runs out, AI Chat and Schedule AI stop answering. Courses, schedules and the watchlist keep working.
          </>
        )}
      </span>
    </SettingsRow>
  );
}

function ThreadCount({ used, limit }: UsedOfLimit) {
  return (
    <span className="inline-flex items-center">
      <Figure>{formatCount(used)}</Figure>&nbsp;<Figure className="text-subtle">{`/ ${formatCount(limit)}`}</Figure>
      <UsageMeter share={shareOf({ used, limit })} tone="ink" size="count" />
    </span>
  );
}

function UsageSheet({ usage }: { usage: Usage }) {
  const budget = toBudget(usage.spend);
  const note = underMeterNote(budget);
  const notice = budget.level === "high" || budget.level === "reached";
  return (
    <>
      <SettingsSheet>
        <SettingsRow
          label="AI budget"
          note={`${formatUsd(budget.limitCents)} per account, lifetime`}
          layout="wide"
          action={budgetStatus(budget.level)}
        >
          <span className="flex flex-wrap items-center gap-y-1.5">
            <span className="whitespace-nowrap">
              <span className="font-mono text-[1.5rem] font-medium leading-none tracking-[-0.02em] tabular">{formatUsd(budget.spentCents)}</span>
              <span className="text-muted-foreground"> of </span>
              <span className="font-mono text-[0.9375rem] tabular">{formatUsd(budget.limitCents)}</span>
            </span>
            <UsageMeter share={budget.share} tone={METER_TONE[budget.level]} size="budget" />
            {note !== null && <span className="ml-3 text-small text-muted-foreground">{note}</span>}
          </span>
        </SettingsRow>
        {notice && <BudgetNotice budget={budget} />}
        <SettingsRow label="Chat threads" layout="short">
          <ThreadCount {...usage.chatThreads} />
        </SettingsRow>
        <SettingsRow label="Schedule AI threads" layout="short">
          <ThreadCount {...usage.scheduleAiThreads} />
        </SettingsRow>
        <SettingsRow label="Chat messages" layout="short">
          <Figure>{formatCount(usage.chatMessages)}</Figure>
        </SettingsRow>
        <SettingsRow label="Schedule AI messages" layout="short">
          <Figure>{formatCount(usage.scheduleAiMessages)}</Figure>
        </SettingsRow>
        <SettingsRow label="Tokens">
          <Figure>{formatCount(usage.tokens.input)}</Figure> <Muted>in</Muted> <Dot /> <Figure>{formatCount(usage.tokens.output)}</Figure>{" "}
          <Muted>out</Muted> <Dot /> <Figure>{formatCount(usage.totalQueries)}</Figure>{" "}
          <Muted>{pluralize(usage.totalQueries, "query", "queries")}</Muted>
        </SettingsRow>
      </SettingsSheet>
      <SettingsFoot>
        <Figure>{formatCount(usage.messagesPerChatThread)}</Figure> messages per chat thread <Dot />{" "}
        <Figure>{formatCount(usage.messagesPerScheduleAiThread)}</Figure> per Schedule AI conversation. Delete old threads anytime. Hit a
        limit? Email{" "}
        <a href={contactMailto()} className={linkClassName}>
          {links.contactEmail}
        </a>{" "}
        from your UW address.
      </SettingsFoot>
    </>
  );
}

function UsageUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <div className="border-t-2 border-t-ink">
        <ErrorState message="Usage data unavailable." onRetry={onRetry} />
      </div>
      <SettingsFoot>Your budget still applies while this is down. Courses, schedules and the watchlist don’t use it.</SettingsFoot>
    </>
  );
}

/**
 * The AI budget and the counts (ST-06 to ST-12, BUG-50, BUG-69): spend against the $5.00 budget with
 * its level in words, threads out of 30, plain message counts, tokens and queries, and the limits
 * the server sends. A failed or malformed answer says only that the figures are unavailable.
 */
export function UsageGroup() {
  const usage = useUsage();
  return (
    <SettingsGroup
      id="usage"
      title="AI usage"
      note="The AI costs real money, so each account has a budget. The limits are the same for everyone."
    >
      <QueryBoundary query={usage} loading={<SettingsLoading label="Loading usage data…" />} error={({ retry }) => <UsageUnavailable onRetry={retry} />}>
        {(data) => <UsageSheet usage={data} />}
      </QueryBoundary>
    </SettingsGroup>
  );
}
