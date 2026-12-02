import { links } from "@/content/links";

/**
 * "Buy me a coffee" (checklist LA-08, ST-14; BUG-27). The Buy Me a Coffee widget is a third-party
 * script, so it is loaded only when someone shows an intent to use it (pointing at or focusing the
 * support link), never at start-up. Opening support never does nothing: until the widget is ready,
 * the support page opens in a new tab instead.
 */

export const SUPPORT_WIDGET_SRC = "https://cdnjs.buymeacoffee.com/1.0.0/widget.prod.min.js";
/** The widget's own button. It is hidden (base.css); clicking it opens the widget's panel. */
const WIDGET_BUTTON_ID = "bmc-wbtn";
/** A widget slower than this is treated as blocked. */
export const SUPPORT_WIDGET_TIMEOUT_MS = 8000;

let widgetLoad: Promise<boolean> | null = null;

const widgetButton = () => document.getElementById(WIDGET_BUTTON_ID);

/**
 * Starts loading the widget (once) and resolves to whether it is ready to open. A blocked, failed
 * or slow load resolves to false and is not retried in this page view.
 */
export function prefetchSupportWidget(): Promise<boolean> {
  widgetLoad ??= new Promise<boolean>((resolve) => {
    const script = document.createElement("script");
    const settle = (ready: boolean) => {
      window.clearTimeout(timer);
      resolve(ready);
    };
    const timer = window.setTimeout(() => settle(false), SUPPORT_WIDGET_TIMEOUT_MS);

    script.src = SUPPORT_WIDGET_SRC;
    script.async = true;
    const settings: Record<string, string> = {
      name: "BMC-Widget",
      id: links.buyMeACoffeeId,
      description: "Support GoodbyeQuest",
      color: "#1F45D6",
      position: "Right",
    };
    for (const [key, value] of Object.entries(settings)) script.setAttribute(`data-${key}`, value);
    script.addEventListener("load", () => {
      // The widget draws itself on DOMContentLoaded, which has long passed by the time it is asked for.
      window.dispatchEvent(new Event("DOMContentLoaded"));
      settle(widgetButton() !== null);
    });
    script.addEventListener("error", () => settle(false));
    document.body.append(script);
  });
  return widgetLoad;
}

/** Whether the widget has drawn its (hidden) button, so a click can open its panel. */
export function isSupportWidgetReady(): boolean {
  return widgetButton() !== null;
}

/** Opens the widget's panel if the widget is ready. Returns whether it did. */
export function openSupportWidget(): boolean {
  const button = widgetButton();
  if (button === null) return false;
  button.click();
  return true;
}

/**
 * Opens support from a click: the widget when it is ready, otherwise the support page in a new tab
 * (and the widget starts loading for next time). Call it from the click handler itself, so the new
 * tab counts as the person's own action and is not blocked.
 */
export function openSupport(): "widget" | "page" {
  if (openSupportWidget()) return "widget";
  window.open(links.buyMeACoffee, "_blank", "noopener,noreferrer");
  void prefetchSupportWidget();
  return "page";
}
