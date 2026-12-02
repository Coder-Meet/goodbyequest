import { ArrowRightIcon } from "@/components/common/icons";
import { linkDrawClassName } from "@/components/common/Links";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { durationMs, easing } from "@/lib/motion";
import { GallerySection } from "../Specimen";

const CURVES = [
  ["settle", "Arrivals: hover in, popovers, the pen"],
  ["travel", "Between two places: sheets, tab rules, meters"],
  ["leave", "Exits, at about 60% of the entrance"],
] as const;

export function MotionSection() {
  return (
    <GallerySection id="motion" title="Motion" note="Drawn once, then still. With reduced motion every duration is zero.">
      <dl className="grid border-t-2 border-t-ink">
        {CURVES.map(([name, job]) => (
          <div key={name} className="grid grid-cols-2 gap-4 border-b border-border py-2.5 max-tablet:grid-cols-1">
            <dt>
              <code className="font-mono text-dense">--ease-{name}</code> cubic-bezier({easing[name].join(", ")})
            </dt>
            <dd>{job}</dd>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-4 border-b border-border py-2.5 max-tablet:grid-cols-1">
          <dt className="font-mono text-dense tabular">{Object.values(durationMs).join(" · ")}ms</dt>
          <dd>fast colour and press · base popovers and hover · panel sheets and dialogs · pen · reveal · hero (landing, once)</dd>
        </div>
      </dl>
      <div className="grid grid-cols-[1.4fr_1.2fr_auto] items-center gap-6 max-lg:grid-cols-1">
        <a href="#motion" className="group grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 border-t border-border bg-card px-3 py-3 transition-colors duration-fast ui-hover:bg-muted">
          <span className="font-mono text-data font-medium transition-colors duration-fast group-ui-hover:text-link">CS 341</span>
          <span>Point at this row: the ground changes in 120ms and the code turns cobalt; nothing moves.</span>
        </a>
        <a href="#motion" className={cn("justify-self-start", linkDrawClassName)}>
          Point at this link: its underline draws from the left in 200ms
        </a>
        <Button size="lg">
          Press and hold
          <ArrowRightIcon />
        </Button>
      </div>
    </GallerySection>
  );
}
