import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { PenArrow, PenNote, PenStrike } from "@/components/common/pen/Pen";
import { HERO } from "../content";
import { About } from "./About";
import { Ending } from "./Ending";
import { Features } from "./Features";
import { Footer } from "./Footer";
import { HowItWorks } from "./HowItWorks";
import { Limits } from "./Limits";
import "./deferred.css";

/**
 * Everything the first paint can do without: the chapters, the footer and the hero's pen marks. It is
 * a chunk of its own, asked for as soon as the hero renders, so the first load of `/` stays inside its
 * 120 kB budget (map 5.13, G-28) while nothing waits for scrolling. The pen marks lose nothing by it:
 * the load sequence draws them from 650ms on (DESIGN-SPEC h).
 */

/** The strike on "Quest.": one filled stroke with pressure (DESIGN-SPEC e, Pen marks). */
export function HeroStrike() {
  return <PenStrike className="lp-strike" />;
}

/** The aside and its arrow back to "Quest.". The note's words are its accessible name. */
export function HeroAside() {
  return (
    <>
      <PenArrow weight={2.5} className="lp-aside__arrow" />
      <PenNote text={HERO.aside} className="lp-aside__note" />
    </>
  );
}

/**
 * A link to one of the chapters ("/#limits") is followed before the chapter exists, so once it does,
 * it is scrolled into view here. The chapters' ids are plain words, so the fragment is compared as
 * written: decoding it would only add a way to throw ("#%E0%A4%A").
 *
 * The arrival jumps (`behavior: "instant"`) instead of taking the page's smooth scrolling: on load
 * the chapter can be thousands of pixels down, and a busy browser abandoned that animation partway,
 * leaving the student chapters early. A jump also needs nothing for reduced motion. In-page links
 * stay smooth: the browser follows them with base.css's `scroll-behavior`, which reduced motion
 * already turns off.
 */
const ARRIVAL_SCROLL: ScrollIntoViewOptions = { behavior: "instant", block: "start" };

function useScrollToLinkedChapter() {
  const { hash } = useLocation();
  // Only the address the page was opened with: later in-page links are followed by the browser.
  const [arrivedAt] = useState(hash);
  useEffect(() => {
    if (arrivedAt !== "") document.getElementById(arrivedAt.slice(1))?.scrollIntoView(ARRIVAL_SCROLL);
  }, [arrivedAt]);
}

export function Chapters() {
  useScrollToLinkedChapter();
  return (
    <>
      <Features />
      <HowItWorks />
      <Limits />
      <About />
      <Ending />
    </>
  );
}

export { Footer };
