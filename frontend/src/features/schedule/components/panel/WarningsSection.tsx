import type { ReactNode } from "react";
import { type Term, useSetNotify } from "@/api";
import { StatusMark } from "@/components/common/StatusBadge";
import { WarningIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import type { Section } from "@/domain/section";
import { sectionCode, sectionName, typeWord, useWatchSection } from "@/features/course-kit";
import { CodeText } from "@/lib/codeText";
import { formatDate } from "@/lib/format";
import { countWord, listNames } from "../../lib/listNames";
import { duplicateTypes, fullSections } from "../../lib/warnings";
import { seatCount } from "../words";
import { PanelSection } from "./PanelSection";

export interface WarningsSectionProps {
  scheduleName: string;
  sections: readonly Section[];
  /** The server's sentences: a missing required section, antirequisites, corequisites (SC-43). */
  serverWarnings: readonly string[];
  term: Term;
  onRemove: (section: Section) => void;
  isRemoving: (classNumber: number) => boolean;
}

function Warning({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-1 border-b border-rule-faint py-1.5 last:border-b-0">
      {mark}
      <div className="text-small">{children}</div>
    </div>
  );
}

/**
 * Warnings (SC-43; spec f): the server's requirement sentences as it writes them, two sections of one
 * type in a course, and each full section with where its watch stands ("Its alert emailed you on
 * 12 Nov and is off now. Turn it on again").
 */
export function WarningsSection({ scheduleName, sections, serverWarnings, term, onRemove, isRemoving }: WarningsSectionProps) {
  const watch = useWatchSection(term);
  const setNotify = useSetNotify();
  const full = fullSections(sections);
  const duplicates = duplicateTypes(sections);
  const count = serverWarnings.length + full.length + duplicates.length;
  if (count === 0) return null;

  return (
    <PanelSection title="Warnings" count={count} aside={full.length === count ? "full sections" : undefined}>
      {serverWarnings.map((text) => (
        <Warning key={text} mark={<WarningIcon size={16} className="translate-y-0.5 text-warning" />}>
          <CodeText text={text} />
        </Warning>
      ))}
      {duplicates.map(({ courseId, sections: twins }) => {
        const [first] = twins;
        const word = first === undefined ? "sections" : (typeWord(first, twins.length) ?? "sections").toLowerCase();
        return (
          <Warning key={courseId + word} mark={<WarningIcon size={16} className="translate-y-0.5 text-warning" />}>
            <p>
              <CodeText
                text={`${scheduleName} has ${countWord(twins.length)} ${courseId} ${word}, ${listNames(twins.map(sectionCode))}. You need one.`}
                codes={twins.map(sectionCode)}
              />
            </p>
            <div className="flex flex-wrap gap-2 pt-1.5">
              {twins.map((twin) => (
                <Button key={twin.classNumber} variant="destructive" size="sm" pending={isRemoving(twin.classNumber)} onClick={() => onRemove(twin)}>
                  Remove <span className="cx">{sectionName(twin)}</span>
                </Button>
              ))}
            </div>
          </Warning>
        );
      })}
      {full.map((section) => {
        const state = watch.stateFor(section);
        let after: ReactNode = null;
        if (state.kind === "watching") {
          const { item } = state;
          const turnOn = (label: string) => (
            <Button variant="link" className="text-small" disabled={setNotify.isPending} onClick={() => setNotify.mutate({ itemId: item.id, enabled: true, termCode: term.code })}>
              {label}
            </Button>
          );
          after =
            item.alert === "armed" ? (
              "It is on your watchlist with an alert on."
            ) : item.alert === "sent" && item.lastNotifiedAt !== null ? (
              <>Its alert emailed you on {formatDate(item.lastNotifiedAt, "dayMonth")} and is off now. {turnOn("Turn it on again")}</>
            ) : (
              <>It is on your watchlist with its alert off. {turnOn("Turn it on")}</>
            );
        } else if (state.kind === "canWatch") {
          after = state.slotsFull ? (
            "Your watchlist is full for this term."
          ) : (
            <Button variant="link" className="text-small" disabled={watch.isPending(section.classNumber)} onClick={() => watch.watch(section)}>
              Watch it
            </Button>
          );
        }
        return (
          <Warning key={section.classNumber} mark={<StatusMark tone="full" />}>
            <span className="font-medium text-destructive">Full </span>
            <CodeText text={`${sectionName(section)} is full (${seatCount(section.seats) ?? ""}). `} codes={[seatCount(section.seats) ?? ""]} />
            {after}
          </Warning>
        );
      })}
    </PanelSection>
  );
}
