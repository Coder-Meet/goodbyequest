import { Link } from "react-router-dom";
import { StatusMark } from "@/components/common/StatusBadge";
import { ENDING } from "../chapterContent";
import { ACTION_LABEL } from "../content";
import { fieldClass } from "../courseField";
import { planAfterSwap, type PrintedSection, SWAP, WATCHED } from "../snapshot";
import { useActionHref } from "../useWayIn";
import { SEAT_WORD, sectionName } from "../week";

const isFull = (section: PrintedSection) => section.seats.status === "full";
const byName = (a: PrintedSection, b: PrintedSection) => sectionName(a).localeCompare(sectionName(b), "en");

/** The section P1 swaps in leads the ones to watch: How it works has just shown it arriving. */
const isSwapTarget = (section: PrintedSection) => section.classNumber === SWAP.to;
const swapTargetFirst = (a: PrintedSection, b: PrintedSection) => Number(isSwapTarget(b)) - Number(isSwapTarget(a));

/** One class number on its course's field, with the course and section over it and its seats under it. */
function ClassNumber({ section }: { section: PrintedSection }) {
  return (
    <li className={`lp-cno ${fieldClass(section)}`}>
      <span className="lp-cno__name font-mono">{sectionName(section)}</span>
      <span className="lp-cno__number font-mono">{section.classNumber}</span>
      <span className="lp-cno__seats">
        {isFull(section) ? (
          <>
            <StatusMark tone="full" className="bg-current" />
            <span>{SEAT_WORD.full}</span>
            <span>{section.classNumber === WATCHED ? ENDING.alertOn : ENDING.watchFromProposal}</span>
          </>
        ) : (
          <>
            <span className="font-mono tabular">
              {section.seats.enrolled}/{section.seats.capacity}
            </span>
            <span>{SEAT_WORD[section.seats.status]}</span>
          </>
        )}
      </span>
    </li>
  );
}

/**
 * The ending (DESIGN-SPEC f): the seven class numbers Quest asks for, five to add now and two that
 * are full and wait on the watchlist, each on its course's colour. Then one line of text with the
 * action; no band, no filled button.
 */
export function Ending() {
  const actionHref = useActionHref();
  const plan = planAfterSwap();
  const addNow = plan.filter((section) => !isFull(section)).sort(byName);
  const watching = plan.filter(isFull).sort(swapTargetFirst);
  return (
    <section className="lp-end" aria-labelledby="lp-end-title">
      <div className="lp-end__open">
        <h2 id="lp-end-title" className="font-display text-title-1">
          {ENDING.title}
        </h2>
        <p className="text-body">{ENDING.lede}</p>
      </div>
      <div className="lp-end__groups">
        <div className="lp-end__group">
          <h3 id="lp-add-now" className="type-label">
            {ENDING.addNow}
          </h3>
          <ol aria-labelledby="lp-add-now">
            {addNow.map((section) => (
              <ClassNumber key={section.classNumber} section={section} />
            ))}
          </ol>
        </div>
        <div className="lp-end__group lp-end__group--watch">
          <h3 id="lp-watching" className="type-label">
            {ENDING.watching}
          </h3>
          <ol aria-labelledby="lp-watching">
            {watching.map((section) => (
              <ClassNumber key={section.classNumber} section={section} />
            ))}
          </ol>
        </div>
      </div>
      <p className="lp-end__go text-body">
        {ENDING.signIn}{" "}
        <Link to={actionHref} className="lp-link font-medium">
          {ACTION_LABEL}
        </Link>
      </p>
    </section>
  );
}
