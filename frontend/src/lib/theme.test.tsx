import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY, ThemeProvider, themeInitScript, useTheme } from "./theme";

/** Makes the system report a dark (or light) preference to every matchMedia query about it. */
function systemPrefers(scheme: "light" | "dark") {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string): MediaQueryList => ({
      matches: query === "(prefers-color-scheme: dark)" && scheme === "dark",
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  );
}

const html = document.documentElement;

afterEach(() => {
  html.className = "";
  html.style.colorScheme = "";
  document.head.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.remove());
});

function ThemeProbe() {
  const { choice, resolved, setChoice } = useTheme();
  return (
    <div>
      <p>
        {choice} / {resolved}
      </p>
      <button type="button" onClick={() => setChoice("dark")}>
        Dark
      </button>
      <button type="button" onClick={() => setChoice("system")}>
        System
      </button>
    </div>
  );
}

describe("useTheme", () => {
  it("reads System and a light screen when no provider is mounted", () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.choice).toBe("system");
    expect(result.current.resolved).toBe("light");
  });
});

describe("ThemeProvider (G-25)", () => {
  it("follows the system by default", () => {
    systemPrefers("dark");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByText("system / dark")).toBeInTheDocument();
    expect(html).toHaveClass("dark");
    expect(html).not.toHaveClass("light");
  });

  it("applies and saves an explicit choice under gq-theme, and System clears it back to the system’s", async () => {
    systemPrefers("light");
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(html).toHaveClass("light");

    await user.click(screen.getByRole("button", { name: "Dark" }));
    expect(screen.getByText("dark / dark")).toBeInTheDocument();
    expect(html).toHaveClass("dark");
    expect(html.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    await user.click(screen.getByRole("button", { name: "System" }));
    expect(screen.getByText("system / light")).toBeInTheDocument();
    expect(html).toHaveClass("light");
  });

  it("starts from the saved choice even when the system disagrees", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    systemPrefers("dark");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByText("light / light")).toBeInTheDocument();
    expect(html).toHaveClass("light");
  });

  it("paints the browser chrome with the ground of the theme on screen", async () => {
    systemPrefers("light");
    const meta = Object.assign(document.createElement("meta"), { name: "theme-color", content: "#ffffff" });
    document.head.append(meta);
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(meta.content).toBe("#F6F4EF");
    await user.click(screen.getByRole("button", { name: "Dark" }));
    expect(meta.content).toBe("#0E0E0D");
  });
});

describe("ThemeProvider: keeping in step", () => {
  /** A system preference the test can change, with the listeners a real MediaQueryList has. */
  function changeableSystem(initial: "light" | "dark") {
    let dark = initial === "dark";
    const listeners = new Set<EventListenerOrEventListenerObject>();
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string): MediaQueryList => ({
        get matches() {
          return query === "(prefers-color-scheme: dark)" && dark;
        },
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => void listeners.add(listener),
        removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => void listeners.delete(listener),
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    );
    return (scheme: "light" | "dark") => {
      dark = scheme === "dark";
      act(() => {
        for (const listener of listeners) {
          if (typeof listener === "function") listener(new Event("change"));
          else listener.handleEvent(new Event("change"));
        }
      });
    };
  }

  it("follows the system when it changes while the choice is System", () => {
    const systemBecomes = changeableSystem("light");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(html).toHaveClass("light");
    systemBecomes("dark");
    expect(screen.getByText("system / dark")).toBeInTheDocument();
    expect(html).toHaveClass("dark");
  });

  it("follows a choice made in another tab", () => {
    systemPrefers("light");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "dark" })));
    expect(screen.getByText("dark / dark")).toBeInTheDocument();
    expect(html).toHaveClass("dark");
  });

  it("still applies a choice for this page when the browser refuses storage", async () => {
    systemPrefers("light");
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Dark" }));
    expect(screen.getByText("dark / dark")).toBeInTheDocument();
    expect(html).toHaveClass("dark");
    await user.click(screen.getByRole("button", { name: "System" }));
    expect(screen.getByText("system / light")).toBeInTheDocument();

    // Once the browser stores it again, the saved choice is what counts.
    vi.restoreAllMocks();
    systemPrefers("light");
    await user.click(screen.getByRole("button", { name: "Dark" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(screen.getByText("dark / dark")).toBeInTheDocument();
  });

  it("holds every transition while the colours swap, and lets them go straight after", async () => {
    systemPrefers("light");
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(document.head.querySelector("style")).toBeNull());
    const added = vi.spyOn(document.head, "append");
    await user.click(screen.getByRole("button", { name: "Dark" }));
    const hold = added.mock.calls.flat().find((node): node is HTMLStyleElement => node instanceof HTMLStyleElement);
    expect(hold?.textContent).toContain("transition:none!important");
    await waitFor(() => expect(hold?.isConnected).toBe(false));
  });
});

describe("themeInitScript (no flash of the wrong theme)", () => {
  // Indirect eval runs the script in the global scope, the way the browser runs an inline <script>.
  const globalEval = eval;
  const run = () => act(() => void globalEval(themeInitScript));

  it.each([
    { saved: null, system: "dark", expected: "dark" },
    { saved: null, system: "light", expected: "light" },
    { saved: "system", system: "dark", expected: "dark" },
    { saved: "light", system: "dark", expected: "light" },
    { saved: "dark", system: "light", expected: "dark" },
  ] as const)("saved $saved on a $system system puts $expected on <html>", ({ saved, system, expected }) => {
    if (saved !== null) window.localStorage.setItem(THEME_STORAGE_KEY, saved);
    systemPrefers(system);
    html.classList.add(expected === "dark" ? "light" : "dark");
    run();
    expect(html.classList.contains(expected)).toBe(true);
    expect(html.classList.contains(expected === "dark" ? "light" : "dark")).toBe(false);
    expect(html.style.colorScheme).toBe(expected);
  });

  it("never throws when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(run).not.toThrow();
  });

  it.each(["dark", "light", "system"] as const)("carries the old app’s %s choice over before the first paint, and leaves the old key for a rollback", (old) => {
    window.localStorage.setItem("theme", old);
    systemPrefers(old === "light" ? "dark" : "light");
    run();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe(old);
    expect(window.localStorage.getItem("theme")).toBe(old);
    // The system is set against the choice, so only a carried-over Light or Dark can explain the class.
    expect(html.classList.contains(old === "dark" ? "dark" : "light")).toBe(true);
  });

  it("keeps a choice made in the new app over the old app’s, and ignores an old value it does not know, leaving it in place", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    window.localStorage.setItem("theme", "dark");
    systemPrefers("light");
    run();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(window.localStorage.getItem("theme")).toBe("dark");
    expect(html.classList.contains("light")).toBe(true);

    window.localStorage.clear();
    window.localStorage.setItem("theme", "sepia");
    run();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem("theme")).toBe("sepia");
  });
});

describe("the old app’s theme choice in the provider", () => {
  it("starts dark for a returning dark-mode student even when the inline script did not run, and saves it under the new key", () => {
    window.localStorage.setItem("theme", "dark");
    systemPrefers("light");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByText("dark / dark")).toBeInTheDocument();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(window.localStorage.getItem("theme")).toBe("dark");
  });

  it("ignores an old value it does not know, and leaves it to the old app", () => {
    window.localStorage.setItem("theme", "sepia");
    systemPrefers("dark");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByText("system / dark")).toBeInTheDocument();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem("theme")).toBe("sepia");
  });

  it("writes every choice made here into the old app’s key, in its own values, so a rollback keeps it", async () => {
    window.localStorage.setItem("theme", "light");
    systemPrefers("light");
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Dark" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(window.localStorage.getItem("theme")).toBe("dark");
    await user.click(screen.getByRole("button", { name: "System" }));
    expect(window.localStorage.getItem("theme")).toBe("system");
  });
});
