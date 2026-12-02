import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

/** Each test gets a fresh module, so whether the widget has loaded never leaks between tests. */
async function loadSupport() {
  vi.resetModules();
  return import("./support");
}

const widgetScript = () => document.querySelector<HTMLScriptElement>("script[data-name='BMC-Widget']");

/** What the real widget does on DOMContentLoaded: draw its (hidden) button. */
function drawWidgetButtonOnDomContentLoaded(onClick: () => void) {
  const draw = () => {
    const button = document.createElement("div");
    button.id = "bmc-wbtn";
    button.addEventListener("click", onClick);
    document.body.append(button);
  };
  window.addEventListener("DOMContentLoaded", draw, { once: true });
}

let open: MockInstance<Window["open"]>;

beforeEach(() => {
  open = vi.spyOn(window, "open").mockReturnValue(null);
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("openSupport (LA-08, ST-14, BUG-27)", () => {
  it("loads nothing until support is asked for", async () => {
    await loadSupport();
    expect(widgetScript()).toBeNull();
  });

  it("opens the support page in a new tab while the widget is not ready, and starts loading it", async () => {
    const { openSupport, SUPPORT_WIDGET_SRC } = await loadSupport();
    expect(openSupport()).toBe("page");
    expect(open).toHaveBeenCalledWith("https://buymeacoffee.com/coursematch", "_blank", "noopener,noreferrer");
    const script = widgetScript();
    expect(script?.src).toBe(SUPPORT_WIDGET_SRC);
    expect(script?.async).toBe(true);
    expect(script?.dataset.id).toBe("coursematch");
  });

  it("opens the widget’s panel once it has loaded, without a new tab", async () => {
    const { openSupport, prefetchSupportWidget } = await loadSupport();
    const panelOpened = vi.fn();
    drawWidgetButtonOnDomContentLoaded(panelOpened);

    const ready = prefetchSupportWidget();
    widgetScript()?.dispatchEvent(new Event("load"));
    await expect(ready).resolves.toBe(true);

    expect(openSupport()).toBe("widget");
    expect(panelOpened).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("asks for the script once, however often it is prefetched", async () => {
    const { prefetchSupportWidget } = await loadSupport();
    void prefetchSupportWidget();
    void prefetchSupportWidget();
    expect(document.querySelectorAll("script[data-name='BMC-Widget']")).toHaveLength(1);
  });

  it("still opens the page when the script is blocked", async () => {
    const { openSupport, prefetchSupportWidget } = await loadSupport();
    const ready = prefetchSupportWidget();
    widgetScript()?.dispatchEvent(new Event("error"));
    await expect(ready).resolves.toBe(false);
    expect(openSupport()).toBe("page");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("treats a widget that never answers as blocked", async () => {
    vi.useFakeTimers();
    const { prefetchSupportWidget, SUPPORT_WIDGET_TIMEOUT_MS } = await loadSupport();
    const ready = prefetchSupportWidget();
    vi.advanceTimersByTime(SUPPORT_WIDGET_TIMEOUT_MS);
    await expect(ready).resolves.toBe(false);
  });

  it("does not count a script that loads without drawing its button as ready", async () => {
    const { prefetchSupportWidget, openSupportWidget } = await loadSupport();
    const ready = prefetchSupportWidget();
    widgetScript()?.dispatchEvent(new Event("load"));
    await expect(ready).resolves.toBe(false);
    expect(openSupportWidget()).toBe(false);
  });
});
