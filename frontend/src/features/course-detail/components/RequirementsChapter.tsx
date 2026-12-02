import type { Requirement } from "../lib/requirements";
import { Chapter } from "./Chapter";

/** Prerequisites, corequisites and antirequisites as the calendar words them (CD-11), only those the course has. */
export function RequirementsChapter({ requirements }: { requirements: readonly Requirement[] }) {
  return (
    <Chapter id="requirements" title="Requirements" note={<p>As written in the UW calendar.</p>}>
      <dl className="cd-kvs">
        {requirements.map((requirement) => (
          <div key={requirement.kind}>
            <dt>{requirement.label}</dt>
            <dd>{requirement.text}</dd>
          </div>
        ))}
      </dl>
    </Chapter>
  );
}
