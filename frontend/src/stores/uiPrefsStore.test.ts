import { describe, expect, it, vi } from "vitest";

/** A fresh copy of the module, so the store loads from whatever the test put in storage. */
async function loadPrefs() {
  vi.resetModules();
  const prefs = await import("./uiPrefsStore");
  const stores = await import("./createUserStore");
  return { ...prefs, ...stores };
}

describe("uiPrefsStore", () => {
  it("starts expanded and remembers the sidebar choice in this browser (SH-07)", async () => {
    const { uiPrefsStore, setSidebarCollapsed } = await loadPrefs();
    expect(uiPrefsStore.getState()).toEqual({ sidebarCollapsed: false });

    setSidebarCollapsed(true);

    expect(JSON.parse(window.localStorage.getItem("gq:device:ui-prefs") ?? "null")).toEqual({
      version: 1,
      state: { sidebarCollapsed: true },
    });
    const reloaded = await loadPrefs();
    expect(reloaded.uiPrefsStore.getState()).toEqual({ sidebarCollapsed: true });
  });

  it("is kept across sign-out and account switches", async () => {
    const { uiPrefsStore, setSidebarCollapsed, setStoreUser, resetUserStores } = await loadPrefs();
    setStoreUser("user-a");
    setSidebarCollapsed(true);
    resetUserStores("user-a");
    setStoreUser("user-b");
    expect(uiPrefsStore.getState()).toEqual({ sidebarCollapsed: true });
  });

  it("falls back to expanded when the stored value is malformed (G-16)", async () => {
    window.localStorage.setItem("gq:device:ui-prefs", JSON.stringify({ version: 1, state: { sidebarCollapsed: "yes" } }));
    const { uiPrefsStore } = await loadPrefs();
    expect(uiPrefsStore.getState()).toEqual({ sidebarCollapsed: false });
  });
});
