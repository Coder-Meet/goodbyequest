import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ChevronDownIcon } from "./icons";

export interface ShowMoreProps {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** How many there are in all: "Show all 9". */
  total: number;
  /** How many show while collapsed: "Show 2". */
  collapsedCount: number;
  /** The id of the list it opens and closes. */
  controls: string;
  className?: string;
}

/**
 * "Show all 9" / "Show 2" (DESIGN-SPEC i, Courses): a quiet button that opens and closes a list,
 * with a chevron that turns. Renders nothing when everything already shows.
 */
export function ShowMore({ expanded, onExpandedChange, total, collapsedCount, controls, className }: ShowMoreProps) {
  if (total <= collapsedCount) return null;
  return (
    <Button
      variant="link"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={() => onExpandedChange(!expanded)}
      className={cn("text-dense", className)}
    >
      {expanded ? `Show ${collapsedCount}` : `Show all ${total}`}
      <ChevronDownIcon size={16} className={cn("transition-transform duration-base ease-settle", expanded && "rotate-180")} />
    </Button>
  );
}
