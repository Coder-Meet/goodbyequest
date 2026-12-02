import type { ComponentType } from "react";
import { pageLoaders } from "@/app/pages";
import { routes } from "@/app/routes";
import { ChatIcon, CoursesIcon, type IconProps, ScheduleIcon, SettingsIcon, WatchlistIcon } from "@/components/common/icons";

export type NavId = "chat" | "schedule" | "courses" | "watchlist" | "settings";

export interface NavItem {
  id: NavId;
  /** The rail's word, and the link's name. */
  label: string;
  /** The phone tab bar's 12px word (DESIGN-SPEC e: "Chat" under the icon). */
  short: string;
  to: string;
  icon: ComponentType<IconProps>;
  /** Path prefixes that belong to this destination, so it stays highlighted on its detail pages. */
  sections: readonly string[];
  /** Fetches the page's code ahead of a click. */
  prefetch: () => Promise<unknown>;
}

/** The figure printed after a destination's dotted leader ("4/5"), for those that have one. */
export type NavCounts = Partial<Record<NavId, string>>;

/** Professor pages have no list of their own; they are reached from courses (SH-05). */
const PROFESSOR_PAGES = "/app/professors";

/** The five destinations, in display order (SH-04). */
export const navItems: readonly NavItem[] = [
  { id: "chat", label: "AI Chat", short: "Chat", to: routes.chat(), icon: ChatIcon, sections: [routes.chat()], prefetch: pageLoaders.chat },
  {
    id: "schedule",
    label: "Schedule",
    short: "Schedule",
    to: routes.schedule(),
    icon: ScheduleIcon,
    sections: [routes.schedule()],
    prefetch: pageLoaders.schedule,
  },
  {
    id: "courses",
    label: "Courses",
    short: "Courses",
    to: routes.courses(),
    icon: CoursesIcon,
    sections: [routes.courses(), PROFESSOR_PAGES],
    prefetch: pageLoaders.courses,
  },
  {
    id: "watchlist",
    label: "Watchlist",
    short: "Watchlist",
    to: routes.watchlist(),
    icon: WatchlistIcon,
    sections: [routes.watchlist()],
    prefetch: pageLoaders.watchlist,
  },
  {
    id: "settings",
    label: "Settings",
    short: "Settings",
    to: routes.settings(),
    icon: SettingsIcon,
    sections: [routes.settings()],
    prefetch: pageLoaders.settings,
  },
];

/** Whether `pathname` is in one of the item's sections. Case-insensitive, like the router's own matching. */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  const path = pathname.toLowerCase();
  return item.sections.some((section) => path === section || path.startsWith(`${section}/`));
}

/**
 * Handlers that fetch the destination's code when its link is pointed at or reached with the
 * keyboard (map 5.9). A failed prefetch is not the user's problem yet: the click that may follow
 * loads the page again and reports a failure then.
 */
export function prefetchHandlers(item: NavItem): { onMouseEnter: () => void; onFocus: () => void } {
  const prefetch = () => {
    item.prefetch().catch(() => undefined);
  };
  return { onMouseEnter: prefetch, onFocus: prefetch };
}
