import { Link, useLocation } from "react-router-dom";
import { TabBar, tabBarItemClassName } from "@/components/common/Rail";
import { isNavItemActive, navItems, prefetchHandlers } from "./nav";

/**
 * Below 768px: the five destinations as a 60px bar along the bottom, each an icon over a 12px word,
 * every one a 44px target (SH-08; DESIGN-SPEC e). The rail is hidden there; Sign out is in the
 * account sheet the phone header opens.
 */
export function TabBarNav() {
  const { pathname } = useLocation();
  return (
    <TabBar label="Main">
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.id}
            to={item.to}
            aria-current={isNavItemActive(item, pathname) ? "page" : undefined}
            className={tabBarItemClassName}
            {...prefetchHandlers(item)}
          >
            <Icon />
            {item.short}
          </Link>
        );
      })}
    </TabBar>
  );
}
