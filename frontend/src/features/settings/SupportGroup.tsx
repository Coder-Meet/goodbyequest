import { ExternalLink, linkClassName } from "@/components/common/Links";
import { SupportButton } from "@/components/common/SupportButton";
import { Button, buttonVariants } from "@/components/ui/button";
import { brand } from "@/content/brand";
import { contactMailto, links } from "@/content/links";
import { cn } from "@/lib/cn";
import { SettingsFoot, SettingsGroup, SettingsRow, SettingsSheet } from "./SettingsLayout";

/** "Buy me a coffee" drawn as the dense secondary button the page uses for its other actions. */
const supportButtonClassName = cn(buttonVariants({ variant: "secondary", size: "sm" }), "no-underline ui-hover:text-foreground");

/**
 * Support and contact (ST-13, ST-14, ST-19): feedback by email, the address, donations, GitHub and
 * LinkedIn, where the answers and data come from, and the version that was built.
 */
export function SupportGroup() {
  return (
    <SettingsGroup id="support" title="Support and contact" note={`${brand.name} is built by one Waterloo student.`}>
      <SettingsSheet>
        <SettingsRow
          label="Feedback"
          action={
            <Button asChild variant="secondary" size="sm">
              <a href={contactMailto(`${brand.name} feedback`)}>Send feedback</a>
            </Button>
          }
        >
          Something wrong or missing? Tell me.
        </SettingsRow>
        <SettingsRow label="Email">
          <a href={contactMailto()} className={cn("font-mono text-data max-tablet:inline-flex max-tablet:min-h-11 max-tablet:items-center", linkClassName)}>
            {links.contactEmail}
          </a>
        </SettingsRow>
        <SettingsRow label="Donations" action={<SupportButton className={supportButtonClassName}>Buy me a coffee</SupportButton>}>
          Free, with no ads and no paid tier. Meet pays the AI bills; donations help.
        </SettingsRow>
        <SettingsRow label="Elsewhere">
          <span className="inline-flex flex-wrap gap-x-6 gap-y-1">
            <ExternalLink href={links.github} className="max-tablet:min-h-11">
              GitHub
            </ExternalLink>
            <ExternalLink href={links.linkedin} className="max-tablet:min-h-11">
              LinkedIn
            </ExternalLink>
          </span>
        </SettingsRow>
      </SettingsSheet>
      <SettingsFoot tone="subtle">
        Answers come from UW’s catalogue, live class schedules and UW Flow. Data from the UW Open Data API, UW Flow and
        RateMyProfessors. Not affiliated with the University of Waterloo. Version <span className="font-mono">{brand.version}</span>.
      </SettingsFoot>
    </SettingsGroup>
  );
}
