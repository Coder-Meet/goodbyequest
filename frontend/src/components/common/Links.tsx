import { type AnchorHTMLAttributes, forwardRef } from "react";
import { contactMailto, links } from "@/content/links";
import { cn } from "@/lib/cn";
import { ExternalIcon } from "./icons";

/** A link in running text (prototype `.link`): underlined at 40% of its colour, full on hover. */
export const linkClassName =
  "underline decoration-1 underline-offset-[3px] [text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)] transition-colors duration-fast ui-hover:text-link ui-hover:[text-decoration-color:currentColor]";

/**
 * A link that stands by itself under a preview, "View details" (prototype `.link--draw`; spec h):
 * no underline at rest, one drawn from the left in 200ms on hover or keyboard focus.
 */
export const linkDrawClassName =
  "bg-[linear-gradient(currentColor,currentColor)] bg-[length:0_1px] bg-left-bottom bg-no-repeat pb-0.5 transition-[background-size,color] duration-base ease-settle ui-hover:bg-[length:100%_1px] focus-visible:bg-[length:100%_1px]";

export interface ExternalLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "target" | "rel"> {
  href: string;
  children: string;
  /** The small external-link icon after the words. On by default. */
  showIcon?: boolean;
}

/** A link that leaves GoodbyeQuest: a new tab, no opener, and it says so to screen readers. */
export const ExternalLink = forwardRef<HTMLAnchorElement, ExternalLinkProps>(
  ({ href, children, showIcon = true, className, ...props }, ref) => (
    <a
      ref={ref}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("inline-flex items-center gap-1.5", linkClassName, className)}
      {...props}
    >
      {children}
      {showIcon && <ExternalIcon size={16} />}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  ),
);
ExternalLink.displayName = "ExternalLink";

/** The ways to reach Meet, as text links: email (with an optional subject line), GitHub, LinkedIn. */
export function ContactLinks({ subject, className }: { subject?: string; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-6 gap-y-1 text-ui", className)}>
      <li>
        <a href={contactMailto(subject)} className={cn("inline-flex min-h-11 items-center", linkClassName)}>
          {links.contactEmail}
        </a>
      </li>
      <li>
        <ExternalLink href={links.github} className="min-h-11">
          GitHub
        </ExternalLink>
      </li>
      <li>
        <ExternalLink href={links.linkedin} className="min-h-11">
          LinkedIn
        </ExternalLink>
      </li>
    </ul>
  );
}
