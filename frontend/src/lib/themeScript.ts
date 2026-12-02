/**
 * The theme's constants that index.html needs before any module loads. Kept free of React and of
 * the DOM types, so the build's own checks can read them too (scripts/static-shell.test.ts compares
 * the inline script in index.html with `themeInitScript`).
 */

/** Saved per browser, not per account: "Saved on this browser" (Settings copy). */
export const THEME_STORAGE_KEY = "gq-theme";

/**
 * Where the old app (next-themes) kept the choice: "light", "dark" or "system". A student whose
 * choice is there and not under `THEME_STORAGE_KEY` gets it carried over, so a returning dark-mode
 * student stays dark after the upgrade. The key is never removed, and a choice made here is written
 * to it as well (`setChoice` in theme.tsx), so a rollback to the previous deployment finds it.
 */
export const LEGACY_THEME_KEY = "theme";

/** The page ground in each theme, for the browser's own chrome (`<meta name="theme-color">`). */
export const THEME_GROUND: Readonly<Record<"light" | "dark", string>> = { light: "#F6F4EF", dark: "#0E0E0D" };

/**
 * The provider's decision, as a script for the top of index.html, so the saved theme is on <html>
 * before the first paint (no flash of the wrong theme), after carrying over the old app's choice
 * (`LEGACY_THEME_KEY`) as the provider does. It must not throw: storage can be blocked, so
 * everything sits in a try.
 */
export const themeInitScript = `(function(){try{var s=localStorage,k=${JSON.stringify(THEME_STORAGE_KEY)},c=s.getItem(k);if(c===null){var o=s.getItem(${JSON.stringify(
  LEGACY_THEME_KEY,
)});if(o==="light"||o==="dark"||o==="system"){s.setItem(k,o);c=o}}var d=c==="dark"||(c!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var e=document.documentElement;e.classList.remove("light","dark");e.classList.add(d?"dark":"light");e.style.colorScheme=d?"dark":"light"}catch(_){}})();`;
