import type { ReactNode } from "react";
import { ConflictTag } from "@/components/common/Counts";
import { contactMailto, links } from "@/content/links";
import { LIMITS, REST } from "../chapterContent";
import { TITLE_1 } from "../typeClasses";

/** What each "rest" row prints at its right edge: the thing itself, as the app prints it. */
const REST_FIGURE: Readonly<Record<(typeof REST.rows)[number]["name"], ReactNode>> = {
  "Calendar export": <span className="font-mono">.ics</span>,
  "Walking times": <span className="font-mono">? min</span>,
  "Conflict checks": <ConflictTag number={1} />,
  "Several schedules": <span className="font-mono">Unlimited</span>,
};

/**
 * The rest, briefly, and What's free, and where it stops (DESIGN-SPEC f), on the Sky field. The
 * limits come from the shared constants that match the backend (LA-06); the first row is the price.
 */
export function Limits() {
  return (
    <section className="lp-sky" aria-labelledby="lp-limits-title">
      <div className="lp-rest">
        <h2 className={`${TITLE_1} lp-rest__title`}>{REST.title}</h2>
        {REST.rows.map((row) => (
          <div key={row.name} className="lp-rest__row">
            <h3>{row.name}</h3>
            <p>{row.text}</p>
            <span className="lp-rest__figure">{REST_FIGURE[row.name]}</span>
          </div>
        ))}
      </div>
      {/* "Limits" and "What's free" land on the limits, not on the rows above them. */}
      <div id="limits" className="lp-limits">
        <h2 id="lp-limits-title" className="type-display text-display-l lp-limits__title">
          {LIMITS.title}
        </h2>
        <div className="lp-limits__card">
          <dl>
            {LIMITS.rows.map((row) => (
              <div key={row.name} className="lp-rate__row">
                <dt>{row.name}</dt>
                <dd>
                  {row.mono ? <span className="lp-rate__value font-mono">{row.value}</span> : row.value}
                  {row.unit !== null && <span className="lp-rate__unit"> {row.unit}</span>}
                </dd>
              </div>
            ))}
          </dl>
          <p className="lp-limits__foot">
            {LIMITS.footBefore}{" "}
            <a className="lp-link" href={contactMailto()}>
              {links.contactEmail}
            </a>{" "}
            {LIMITS.footAfter}
          </p>
        </div>
      </div>
    </section>
  );
}
