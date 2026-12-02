import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { Wordmark } from "@/components/common/BrandLockup";
import { ExternalLink } from "@/components/common/Links";
import { SupportButton } from "@/components/common/SupportButton";
import { brand } from "@/content/brand";
import { contactMailto, links } from "@/content/links";
import { ABOUT, FOOTER } from "../chapterContent";
import { CHAPTERS } from "../content";
import { WayInLink } from "./WayInLink";

/** The footer (DESIGN-SPEC f), on ink: the wordmark, one row of links, the non-affiliation and data line. */
export function Footer() {
  return (
    <footer className="lp-foot lp-ink dark">
      <Link to={routes.landing()} className="lp-foot__brand" aria-label={`${brand.name}, home`}>
        <Wordmark height={20} className="pointer-events-none" />
      </Link>
      <nav className="lp-foot__links" aria-label="Footer">
        {CHAPTERS.map((chapter) => (
          <a key={chapter.id} href={`#${chapter.id}`}>
            {chapter.footer}
          </a>
        ))}
        <WayInLink />
        <ExternalLink href={links.github} showIcon={false} className="no-underline">
          GitHub
        </ExternalLink>
        <ExternalLink href={links.linkedin} showIcon={false} className="no-underline">
          LinkedIn
        </ExternalLink>
        <a href={contactMailto()}>Email</a>
        <a href={contactMailto("Feedback")}>Feedback</a>
        <SupportButton className="font-normal no-underline">{ABOUT.support}</SupportButton>
      </nav>
      <p className="lp-foot__legal text-small">{FOOTER.legal}</p>
    </footer>
  );
}
