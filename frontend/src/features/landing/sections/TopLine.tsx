import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { brand } from "@/content/brand";
import { WayInLink } from "./WayInLink";

/**
 * The top line (DESIGN-SPEC f): the wordmark over the week's time gutter and one way in at the top
 * of the side column. Not sticky, no row of links: the page's index is typeset in the hero.
 */
export function TopLine() {
  return (
    <header className="lp-top">
      <Link to={routes.landing()} className="lp-top__brand" aria-label={`${brand.name}, home`}>
        {/* The brand's wordmark mask (BrandLockup draws the same one), here without tailwind-merge. */}
        <span aria-hidden="true" className="lp-wordmark bg-foreground [mask:url('/brand/wordmark.svg')_center/contain_no-repeat]" />
      </Link>
      <WayInLink className="lp-top__way-in" />
    </header>
  );
}
