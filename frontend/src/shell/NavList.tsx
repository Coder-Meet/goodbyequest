import { Link, useLocation } from "react-router-dom";
import { railItemClassName, RailItemContent, RailNav } from "@/components/common/Rail";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { isNavItemActive, type NavCounts, type NavItem, navItems, prefetchHandlers } from "./nav";

interface NavListProps {
  /** Icons only: the label and the count stay the link's name, and the label shows as a tooltip (SH-07). */
  iconsOnly?: boolean;
  /** Printed after a dotted leader ("Watchlist 4/5"). A destination with no count, or whose count has not loaded, prints none. */
  counts?: NavCounts;
  /** Receives the element under AI Chat that the chat history is drawn into (see RailChatHistory.tsx). Only with labels. */
  chatHistorySlotRef?: (element: HTMLDivElement | null) => void;
}

/** The rail's five destinations at 40px, the current one ink with a cobalt bar (SH-04, SH-05; DESIGN-SPEC e). */
export function NavList({ iconsOnly = false, counts = {}, chatHistorySlotRef }: NavListProps) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Main">
      <RailNav>
        {navItems.map((item) => (
          <li key={item.id}>
            <NavItemLink item={item} active={isNavItemActive(item, pathname)} iconsOnly={iconsOnly} count={counts[item.id]} />
            {item.id === "chat" && !iconsOnly && chatHistorySlotRef !== undefined && <div ref={chatHistorySlotRef} />}
          </li>
        ))}
      </RailNav>
    </nav>
  );
}

interface NavItemLinkProps {
  item: NavItem;
  active: boolean;
  iconsOnly: boolean;
  count: string | undefined;
}

function NavItemLink({ item, active, iconsOnly, count }: NavItemLinkProps) {
  const Icon = item.icon;
  const link = (
    <Link
      to={item.to}
      aria-current={active ? "page" : undefined}
      className={cn(railItemClassName, iconsOnly && "justify-center px-0")}
      {...prefetchHandlers(item)}
    >
      {iconsOnly ? (
        <>
          <Icon />
          <span className="sr-only">{item.label}</span>
          {count !== undefined && <span className="sr-only">, {count}</span>}
        </>
      ) : (
        <RailItemContent icon={<Icon />} label={item.label} count={count} />
      )}
    </Link>
  );

  if (!iconsOnly) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}
