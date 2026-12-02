import { setSidebarCollapsed, uiPrefsStore } from "@/stores/uiPrefsStore";

/**
 * The sidebar's collapsed state (SH-07). Remembered per browser, not per account, and kept on
 * sign-out: it lives in the device preferences (`gq:device:ui-prefs`, FRONTEND-MAP 5.6). A browser
 * that refuses storage still collapses the sidebar; it just will not remember it.
 */
export function useSidebarCollapsed(): [collapsed: boolean, setCollapsed: (collapsed: boolean) => void] {
  const collapsed = uiPrefsStore((prefs) => prefs.sidebarCollapsed);
  return [collapsed, setSidebarCollapsed];
}
