import { useUsage } from "@/api";
import { PageHeader } from "@/components/common/PageHeader";
import { PageOfflineStrip } from "@/shell/PageOfflineStrip";
import { AccountGroup } from "./AccountGroup";
import { SessionGroup } from "./SessionGroup";
import { SupportGroup } from "./SupportGroup";
import { TermGroup } from "./TermGroup";
import { ThemeGroup } from "./ThemeGroup";
import { TourGroup } from "./TourGroup";
import { UsageGroup } from "./UsageGroup";

/** Offline, the strip under the head says how old the usage figures are (the page's only live data). */
function SettingsOfflineStrip() {
  const { dataUpdatedAt } = useUsage();
  return <PageOfflineStrip showing="AI usage figures" dataUpdatedAt={dataUpdatedAt} />;
}

/**
 * Settings (`/app/settings`; map 2.15, `settings.html`): account, term, AI usage, theme, support,
 * the tour and sign-out, each a group with its title in the margin. On phones the shell's header
 * names the page, so the page head is left to screen readers there.
 */
export function Component() {
  return (
    <>
      <PageHeader
        title="Settings"
        actions={<p className="text-small text-muted-foreground max-tablet:hidden">Changes save as you make them.</p>}
        className="max-tablet:min-h-0 max-tablet:border-b-0 max-tablet:p-0 max-tablet:[&_h1]:sr-only"
      />
      <SettingsOfflineStrip />
      <div className="pb-16">
        <AccountGroup />
        <TermGroup />
        <UsageGroup />
        <ThemeGroup />
        <SupportGroup />
        <TourGroup />
        <SessionGroup />
      </div>
    </>
  );
}
