import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { safeStorage } from "@/stores/storage";
import { LEGACY_THEME_KEY, THEME_GROUND, THEME_STORAGE_KEY } from "./themeScript";

export { THEME_GROUND, THEME_STORAGE_KEY, themeInitScript } from "./themeScript";

/**
 * The theme: System, Light or Dark (DESIGN-SPEC b.4). The choice is saved on this browser; the
 * provider keeps the `light` or `dark` class and `color-scheme` on <html> in step with it and with
 * the system, and the tokens in src/styles/tokens.css do the rest. Before the app loads, the inline
 * copy of `themeInitScript` in index.html has already put the same class there.
 *
 * Written here rather than with a library because it sits in the first load of every page.
 */

export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type ResolvedTheme = Exclude<ThemeChoice, "system">;

const isThemeChoice = (value: string | null): value is ThemeChoice => THEME_CHOICES.some((choice) => choice === value);

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** A choice the browser would not store (storage blocked or full): it holds for this page. */
let unsavedChoice: ThemeChoice | null = null;
const listeners = new Set<() => void>();

/**
 * The old app's choice, carried over when nothing is saved under the new key (the inline script in
 * index.html has usually done it already, before the first paint). The old key stays for a rollback.
 */
function importLegacyChoice(): ThemeChoice | null {
  const legacy = safeStorage.get(LEGACY_THEME_KEY);
  if (!isThemeChoice(legacy)) return null;
  safeStorage.set(THEME_STORAGE_KEY, legacy);
  return legacy;
}

function readChoice(): ThemeChoice {
  if (unsavedChoice !== null) return unsavedChoice;
  const saved = safeStorage.get(THEME_STORAGE_KEY) ?? importLegacyChoice();
  return isThemeChoice(saved) ? saved : "system";
}

const systemQuery = (): MediaQueryList | null => (typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null);

/**
 * Every state the theme can be in, by a string key, so React sees one snapshot until it really
 * changes. The keys hold no colon: Tailwind scans source text and would read one as a variant.
 */
const THEME_STATES = {
  "system-light": { choice: "system", resolved: "light" },
  "system-dark": { choice: "system", resolved: "dark" },
  light: { choice: "light", resolved: "light" },
  dark: { choice: "dark", resolved: "dark" },
} as const satisfies Record<string, { choice: ThemeChoice; resolved: ResolvedTheme }>;
type ThemeSnapshot = keyof typeof THEME_STATES;

function readSnapshot(): ThemeSnapshot {
  const choice = readChoice();
  if (choice !== "system") return choice;
  return systemQuery()?.matches === true ? "system-dark" : "system-light";
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const system = systemQuery();
  system?.addEventListener("change", onChange);
  // Another tab of the app chose a theme.
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    system?.removeEventListener("change", onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setChoice(choice: ThemeChoice): void {
  unsavedChoice = safeStorage.set(THEME_STORAGE_KEY, choice) ? null : choice;
  // In the old app's own key and values too, so a rollback to the previous deployment keeps it.
  safeStorage.set(LEGACY_THEME_KEY, choice);
  for (const listener of listeners) listener();
}

export interface ThemeState {
  choice: ThemeChoice;
  /** What is on screen now: the choice, or the system's when the choice is System. */
  resolved: ResolvedTheme;
  setChoice: (choice: ThemeChoice) => void;
}

/** The current choice and the theme on screen. Works without a provider. */
export function useTheme(): ThemeState {
  const snapshot = useSyncExternalStore(subscribe, readSnapshot, (): ThemeSnapshot => "system-light");
  return { ...THEME_STATES[snapshot], setChoice };
}

/** Puts the theme on <html>, with transitions held for one frame so nothing animates the swap. */
function applyTheme(resolved: ResolvedTheme): void {
  const root = document.documentElement;
  if (root.classList.contains(resolved) && root.style.colorScheme === resolved) return;
  const hold = document.createElement("style");
  hold.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.append(hold);
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
  // Reading a style makes the browser take the new colours before the hold goes.
  window.getComputedStyle(root).getPropertyValue("color");
  window.setTimeout(() => hold.remove(), 1);
}

/** Mount once, above everything that reads the theme: it keeps <html> and the browser's chrome in step. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { resolved } = useTheme();
  useEffect(() => {
    applyTheme(resolved);
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      meta.content = THEME_GROUND[resolved];
    }
  }, [resolved]);
  return <>{children}</>;
}
