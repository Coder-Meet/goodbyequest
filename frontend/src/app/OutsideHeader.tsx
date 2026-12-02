import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { brand } from "@/content/brand";
import { PlainWordmark } from "./plainMarks";
import { routes } from "./routes";

const homeLinkClassName = "inline-flex min-h-11 items-center";
const homeLinkLabel = `${brand.name}, home`;

interface OutsideHeaderProps {
  /**
   * How the wordmark leads home: "router" stays in the app; "document" is a full page load, for the
   * crash screens, which sit outside the router and should start again from a clean state.
   */
  home: "router" | "document";
  /** At most one quiet link on the right ("Sign in"). */
  children?: ReactNode;
}

/**
 * The header of a screen outside the app shell (DESIGN-SPEC m.8, the sign-in page's `.ahead`): 56px,
 * the unstruck wordmark at the page margin, one link on the right, a hairline below.
 */
export function OutsideHeader({ home, children }: OutsideHeaderProps) {
  const wordmark = <PlainWordmark height={21} />;
  return (
    <header className="flex h-page-head shrink-0 items-center justify-between gap-4 border-b border-border px-margin">
      {home === "router" ? (
        <Link to={routes.landing()} aria-label={homeLinkLabel} className={homeLinkClassName}>
          {wordmark}
        </Link>
      ) : (
        <a href={routes.landing()} aria-label={homeLinkLabel} className={homeLinkClassName}>
          {wordmark}
        </a>
      )}
      {children}
    </header>
  );
}

/** The header's quiet link: 44px tall, no underline until hovered. */
export const outsideHeaderLinkClassName = "inline-flex min-h-11 items-center font-medium transition-colors duration-fast ui-hover:text-link";
