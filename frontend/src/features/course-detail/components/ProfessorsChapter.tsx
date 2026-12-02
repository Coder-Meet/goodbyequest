import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { linkClassName } from "@/components/common/Links";
import { RuledCell, RuledHead, RuledHeadCell, RuledRow, RuledTable } from "@/components/common/RuledTable";
import type { CourseProfessor } from "@/domain/professor";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import { rmpParts } from "../lib/professors";
import { Chapter } from "./Chapter";

/** A professor's own UW Flow figure: one decimal in mono, a dash where nobody has rated them. */
function Figure({ value, label }: { value: number | null; label: string }) {
  return value === null ? (
    <span title={`${label}: no ratings yet`} className="font-mono text-data text-subtle">
      <span aria-hidden="true">–</span>
      <span className="sr-only">No ratings yet</span>
    </span>
  ) : (
    <span className="font-mono text-data font-medium tabular">{value.toFixed(1)}</span>
  );
}

function RmpLine({ professor }: { professor: CourseProfessor }) {
  const parts = rmpParts(professor.rmp);
  if (parts.length === 0) return <span className="text-subtle">No RateMyProfessors rating</span>;
  return (
    <span className="text-muted-foreground">
      <span className="tablet:hidden">RateMyProfessors </span>
      {parts.map((part, index) => (
        <span key={part.key}>
          {index > 0 && " · "}
          {part.before}
          <span className="font-mono tabular">{part.figure}</span>
          {part.after}
        </span>
      ))}
    </span>
  );
}

export interface ProfessorsChapterProps {
  courseId: string;
  professors: readonly CourseProfessor[];
  /** UW Flow ratings not tied to a named instructor. */
  unnamedRatings: number;
  termLabel: string;
}

/**
 * Who has taught the course (CD-19, CD-20; DESIGN-SPEC f, Course): each name links to the
 * professor's page, then their UW Flow figures and their RateMyProfessors line, or a sentence where
 * there is none. The placeholder "Unknown" is not a person, so its ratings are counted in the note
 * instead of listed.
 */
export function ProfessorsChapter({ courseId, professors, unnamedRatings, termLabel }: ProfessorsChapterProps) {
  const unnamed =
    unnamedRatings === 0
      ? ""
      : unnamedRatings === 1
        ? " Another rating is not tied to a named instructor, so it is left out here."
        : ` Another ${formatCount(unnamedRatings)} ratings are not tied to a named instructor, so they are left out here.`;
  return (
    <Chapter
      id="professors"
      title="Professors"
      note={
        <p>
          Who has taught {courseId}, not who teaches it in {termLabel}.{unnamed}
        </p>
      }
    >
      <RuledTable label={`Professors who have taught ${courseId}`} columns="var(--cd-cols)" className="cd-profs">
        <RuledHead>
          <RuledHeadCell>Professor</RuledHeadCell>
          <RuledHeadCell className="text-right">Liked</RuledHeadCell>
          <RuledHeadCell className="text-right">Clear</RuledHeadCell>
          <RuledHeadCell className="text-right">Engaging</RuledHeadCell>
          <RuledHeadCell className="cd-profs__count text-right">Ratings</RuledHeadCell>
          <RuledHeadCell className="cd-profs__rmp max-tablet:sr-only">RateMyProfessors</RuledHeadCell>
        </RuledHead>
        {professors.map((professor) => (
          <RuledRow key={professor.id}>
            <RuledCell>
              <Link to={routes.professor(professor.id)} className={cn("inline-flex min-h-11 items-center tablet:min-h-0", linkClassName)}>
                {professor.name}
              </Link>
            </RuledCell>
            <RuledCell className="text-right">
              <Figure value={professor.ratings.liked} label="Liked" />
            </RuledCell>
            <RuledCell className="text-right">
              <Figure value={professor.ratings.clear} label="Clear" />
            </RuledCell>
            <RuledCell className="text-right">
              <Figure value={professor.ratings.engaging} label="Engaging" />
            </RuledCell>
            <RuledCell className="cd-profs__count text-right font-mono text-data text-muted-foreground tabular">{formatCount(professor.uwflowCount)}</RuledCell>
            <RuledCell className="cd-profs__rmp text-small">
              <RmpLine professor={professor} />
            </RuledCell>
          </RuledRow>
        ))}
      </RuledTable>
    </Chapter>
  );
}
