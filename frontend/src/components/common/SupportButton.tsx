import { type MouseEvent, useState } from "react";
import { links } from "@/content/links";
import { cn } from "@/lib/cn";
import { isSupportWidgetReady, openSupportWidget, prefetchSupportWidget } from "@/lib/support";

/** A click the browser should handle itself: a new tab or window, a download. */
const asksForTheBrowser = (event: MouseEvent) => event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * "Buy me a coffee" (checklist LA-08, ST-14). A real link to the support page, so it always works:
 * pointing at it or focusing it starts loading the widget, and once the widget is ready a plain click
 * opens its panel instead of the page. Until then it tells screen readers that it opens a new tab.
 * It never does nothing.
 */
export function SupportButton({ children = "buying me a coffee", className }: { children?: string; className?: string }) {
  const [widgetReady, setWidgetReady] = useState(isSupportWidgetReady);
  const prefetch = () => void prefetchSupportWidget().then(setWidgetReady);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (asksForTheBrowser(event)) return;
    if (openSupportWidget()) event.preventDefault();
  };
  return (
    <a
      href={links.buyMeACoffee}
      target="_blank"
      rel="noopener noreferrer"
      onPointerEnter={prefetch}
      onFocus={prefetch}
      onClick={onClick}
      className={cn(
        "font-medium underline decoration-1 underline-offset-[3px] transition-colors duration-fast ui-hover:text-link hit-44",
        className,
      )}
    >
      {children}
      {!widgetReady && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}
