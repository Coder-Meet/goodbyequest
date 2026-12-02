import { Link } from "react-router-dom";
import { ArrowRightIcon } from "@/components/common/icons";
import { CodeText } from "@/lib/codeText";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { ACTION_LABEL, CHAPTERS, HERO } from "../content";
import { useActionHref } from "../useWayIn";
import { DeferredSlot } from "../DeferredSlot";
import { HeroAside, HeroStrike } from "./deferredParts";
import { HeroWeek } from "./HeroWeek";

const TITLE_ID = "lp-title";
const CAPTION_ID = "lp-week-caption";
const INDEX_LABEL_ID = "lp-index-label";

/**
 * From this width the hero is two columns (landing.css switches to one under 900px), with the index
 * at the top of the side column.
 */
const SIDE_BY_SIDE = "(min-width: 900px)";

/** "On this page": the chapters, as a ruled index. */
function ChapterIndex() {
  return (
    <nav className="lp-side lp-index" aria-labelledby={INDEX_LABEL_ID}>
      <p id={INDEX_LABEL_ID} className="type-label">
        {HERO.indexLabel}
      </p>
      {CHAPTERS.map((chapter) => (
        <a key={chapter.id} href={`#${chapter.id}`}>
          <span>{chapter.index}</span>
          <ArrowRightIcon size={16} />
        </a>
      ))}
    </nav>
  );
}

/**
 * "Goodbye, Quest." printed in the empty morning of a real week, and the side column (DESIGN-SPEC
 * f). The source order is the reading order, so the keyboard follows the eye (DESIGN-SPEC j). On a
 * phone: headline, aside, lede, action, the week, the facts, the caption, the index. Side by side,
 * the index heads the side column, so it comes straight after the headline; landing.css places the
 * week on the left under the headline and the rest in the side column.
 */
export function Hero() {
  const actionHref = useActionHref();
  const sideBySide = useMediaQuery(SIDE_BY_SIDE);
  const [goodbye, quest] = HERO.title;
  return (
    <section className="lp-hero" aria-labelledby={TITLE_ID}>
      <h1 id={TITLE_ID} className="lp-title type-display">
        <span>
          <span className="lp-title__line">
            <span>{goodbye}</span>
          </span>{" "}
          <span className="lp-title__line">
            <span className="lp-title__quest">
              {quest}
              <DeferredSlot>
                <HeroStrike />
              </DeferredSlot>
            </span>
          </span>
        </span>
      </h1>
      {sideBySide && <ChapterIndex />}
      <p className="lp-aside">
        <DeferredSlot>
          <HeroAside />
        </DeferredSlot>
      </p>
      <p className="lp-side lp-lede text-lede">{HERO.lede}</p>
      <Link to={actionHref} className="lp-side lp-go">
        {ACTION_LABEL}
        <ArrowRightIcon size={20} />
      </Link>
      <HeroWeek captionId={CAPTION_ID} />
      <dl className="lp-side lp-facts">
        {HERO.facts.map(([term, value]) => (
          <div key={term}>
            <dt className="type-label">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p id={CAPTION_ID} className="lp-side lp-caption text-small text-muted-foreground">
        <CodeText text={HERO.caption} />
      </p>
      {!sideBySide && <ChapterIndex />}
    </section>
  );
}
