import { forwardRef, type InputHTMLAttributes } from "react";
import { inputClassName } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { Kbd } from "./Counts";
import { SearchIcon } from "./icons";

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** The keyboard shortcut shown at the right on desktops ("/"). Wire the key itself in the page. */
  shortcut?: string;
}

/**
 * The search box (DESIGN-SPEC e, Input): 52px, a 20px search icon 14px from the left, a keycap at
 * the right on desktops only, 16px text. Give it an accessible name with aria-label or a label.
 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(({ shortcut, className, ...props }, ref) => (
  <span className={cn("relative block", className)}>
    <SearchIcon className="pointer-events-none absolute left-3.5 top-4 text-muted-foreground" />
    <input
      ref={ref}
      type="search"
      className={cn(inputClassName, "h-control-large pl-11 pr-12 text-body [&::-webkit-search-cancel-button]:hidden")}
      {...props}
    />
    {shortcut !== undefined && <Kbd className="absolute right-3 top-3.5 max-tablet:hidden">{shortcut}</Kbd>}
  </span>
));
SearchInput.displayName = "SearchInput";
