import { ConflictTag } from "@/components/common/Counts";
import { StatusBadge } from "@/components/common/StatusBadge";
import { COLOUR_GROUPS, COURSE_COLOUR_NAMES } from "@/styles/tokens";
import { cn } from "@/lib/cn";
import { GallerySection, Specimen, ThemePair } from "../Specimen";

const ROLES = [
  ["background", "Page, rail, heads"],
  ["card", "Tables, inputs, lists"],
  ["muted", "Hover ground, skeletons"],
  ["border", "Hairlines"],
  ["input", "Anything you type in or toggle"],
  ["foreground", "Ink"],
  ["muted-foreground", "Secondary text"],
  ["subtle", "Labels, column heads"],
  ["primary", "The one filled action"],
  ["ring", "Focus ring, selected edge"],
  ["pen", "The pen"],
  ["primary-tint", "Selected row"],
] as const;

const SWATCH: Record<(typeof ROLES)[number][0], string> = {
  background: "bg-background",
  card: "bg-card",
  muted: "bg-muted",
  border: "bg-border",
  input: "bg-input",
  foreground: "bg-foreground",
  "muted-foreground": "bg-muted-foreground",
  subtle: "bg-subtle",
  primary: "bg-primary",
  ring: "bg-ring",
  pen: "bg-pen",
  "primary-tint": "bg-primary-tint",
};

const COURSE_FIELDS = ["bg-c1 text-c1-deep", "bg-c2 text-c2-deep", "bg-c3 text-c3-deep", "bg-c4 text-c4-deep", "bg-c5 text-c5-deep", "bg-c6 text-c6-deep", "bg-c7 text-c7-deep", "bg-c8 text-c8-deep"] as const;

const tokenCount = COLOUR_GROUPS.reduce((sum, group) => sum + group.tokens.length, 0);

export function ColourSection() {
  return (
    <GallerySection id="colour" title="Colour" note="Paper and ink print; cobalt is the student. Course colours belong to courses, status hues to seats.">
      <Specimen title="Paper, ink and cobalt" caption={`${tokenCount} colour tokens per theme, from src/styles/tokens.ts. Never map cobalt to shadcn’s accent: accent is the neutral hover ground.`}>
        <ThemePair>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
            {ROLES.map(([role, use]) => (
              <li key={role} className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
                <span className={cn("row-span-2 size-11 shadow-[inset_0_0_0_1px_hsl(var(--border))]", SWATCH[role])} />
                <code className="font-mono text-dense font-medium">--{role}</code>
                <span className="text-small text-muted-foreground">{use}</span>
              </li>
            ))}
          </ul>
        </ThemePair>
      </Specimen>
      <Specimen title="Status, always with a word and a shape" caption="The mark fills as the section fills: outlined, half, solid; dashed when unknown. Red means full, conflict, remove, error.">
        <ThemePair>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <StatusBadge tone="open" />
            <StatusBadge tone="nearlyFull" />
            <StatusBadge tone="full" />
            <StatusBadge tone="unknown">Unknown</StatusBadge>
            <span className="inline-flex items-center gap-2 text-small text-muted-foreground">
              <ConflictTag number={1} /> Conflict: ring, hatch, number, sentence
            </span>
          </div>
        </ThemePair>
      </Specimen>
      <Specimen title="Eight course colours" caption="A field and the deep printed on it; at night the fields dim and the deep stays. Every block also prints its code, so colour is never the only key.">
        <ThemePair>
          <ul className="grid grid-cols-4 gap-1.5 max-tablet:grid-cols-2">
            {COURSE_FIELDS.map((field, index) => (
              <li key={field} className={cn("flex h-16 items-end justify-between px-3 py-2", field)}>
                <span className="font-mono text-small font-medium">c{index + 1}</span>
                <span className="text-ui font-medium">{COURSE_COLOUR_NAMES[index]}</span>
              </li>
            ))}
          </ul>
        </ThemePair>
      </Specimen>
    </GallerySection>
  );
}
