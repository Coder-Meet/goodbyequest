import { z } from "zod";
import { createDeviceStore } from "./createUserStore";

export interface UiPrefs {
  /** The app shell's sidebar shows icons only (SH-07). */
  sidebarCollapsed: boolean;
}

/**
 * Preferences that belong to this browser rather than to an account, kept across sign-out
 * (`gq:device:ui-prefs`). The theme is not here: `@/lib/theme` stores it under `gq-theme`, where
 * the inline script in index.html reads it before the first paint, and a second copy would drift.
 */
export const uiPrefsStore = createDeviceStore<UiPrefs>("ui-prefs", {
  version: 1,
  schema: z.object({ sidebarCollapsed: z.boolean() }),
  initialState: { sidebarCollapsed: false },
});

export function setSidebarCollapsed(collapsed: boolean): void {
  uiPrefsStore.setState({ sidebarCollapsed: collapsed });
}
