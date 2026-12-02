import { ExternalLink } from "@/components/common/Links";
import { SupportButton } from "@/components/common/SupportButton";
import { contactMailto, links } from "@/content/links";
import { ABOUT } from "../chapterContent";

/** A signed note in Meet's voice (DESIGN-SPEC f, About), then the ways to reach him (LA-07, LA-08). */
export function About() {
  return (
    <section id="about" className="lp-about" aria-labelledby="lp-about-title">
      <h2 id="lp-about-title" className="sr-only">
        {ABOUT.heading}
      </h2>
      <div className="lp-about__note">
        {ABOUT.paragraphs.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        <p className="lp-about__sign">
          <span className="font-display">{ABOUT.name}</span>
          <span className="text-small text-muted-foreground">{ABOUT.role}</span>
        </p>
        <ul className="lp-about__links">
          <li>
            <ExternalLink href={links.github} showIcon={false}>
              GitHub
            </ExternalLink>
          </li>
          <li>
            <ExternalLink href={links.linkedin} showIcon={false}>
              LinkedIn
            </ExternalLink>
          </li>
          <li>
            <a className="lp-link" href={contactMailto()}>
              {links.contactEmail}
            </a>
          </li>
          <li>
            <SupportButton className="font-normal">{ABOUT.support}</SupportButton>
          </li>
        </ul>
      </div>
    </section>
  );
}
