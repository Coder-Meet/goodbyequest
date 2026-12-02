import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { BrandMark } from "@/components/common/BrandLockup";
import { CollapseIcon } from "@/components/common/icons";
import { railBrandClassName, RailBrandContent } from "@/components/common/Rail";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { brand } from "@/content/brand";
import { cn } from "@/lib/cn";

interface RailHeadProps {
  iconsOnly: boolean;
  collapsed: boolean;
  onToggle: () => void;
}

/**
 * The rail's brand row (DESIGN-SPEC e): 56px, the mark and the unstruck wordmark leading home; the
 * mark alone when the rail shows icons only. Beside it, the toggle that collapses the rail to icons
 * (SH-06, SH-07), from 1200px up: below that the rail shows icons only anyway. Its name stays
 * "Sidebar labels" and `aria-expanded` says whether they show, as the ARIA practices advise for a
 * disclosure. Not "Sidebar": that is the rail's own landmark name, and the two would read alike.
 */
export function RailHead({ iconsOnly, collapsed, onToggle }: RailHeadProps) {
  return (
    <div className={cn("flex shrink-0 border-b border-border", iconsOnly ? "flex-col" : "h-page-head items-center")}>
      <Link
        to={routes.landing()}
        aria-label={`${brand.name}, home`}
        className={cn(railBrandClassName, "border-b-0", iconsOnly ? "justify-center px-0" : "min-w-0 flex-1")}
      >
        {iconsOnly ? <BrandMark size={24} /> : <RailBrandContent />}
      </Link>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Sidebar labels"
            aria-expanded={!collapsed}
            onClick={onToggle}
            className={cn("hidden xl:inline-flex", iconsOnly ? "mx-auto mb-2" : "mr-2")}
          >
            {/* The design has one glyph, its arrow pointing in; mirrored, it points out. */}
            <CollapseIcon className={collapsed ? "-scale-x-100" : undefined} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{collapsed ? "Show labels" : "Icons only"}</TooltipContent>
      </Tooltip>
    </div>
  );
}
