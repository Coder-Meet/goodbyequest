import { describe, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import {
  createDeviceStore,
  createUserStore,
  getStoreUser,
  resetUserStores,
  setStoreUser,
  type UserStoreOptions,
} from "./createUserStore";

interface Draft {
  text: string;
}
const options: UserStoreOptions<Draft> = {
  version: 2,
  schema: z.object({ text: z.string() }),
  initialState: { text: "" },
};

const stored = (key: string): unknown => JSON.parse(window.localStorage.getItem(key) ?? "null");
const store = (key: string, value: unknown) => window.localStorage.setItem(key, JSON.stringify(value));

// Each test uses its own store name: a store stays registered for the life of the module.
describe("createUserStore", () => {
  it("writes under a key scoped to the signed-in user, with the version", () => {
    setStoreUser("user-a");
    const draft = createUserStore("draft-write", options);
    draft.setState({ text: "hello" });
    expect(stored("gq:user-a:draft-write")).toEqual({ version: 2, state: { text: "hello" } });
  });

  it("reads back what the same user stored earlier", () => {
    store("gq:user-a:draft-read", { version: 2, state: { text: "kept" } });
    setStoreUser("user-a");
    expect(createUserStore("draft-read", options).getState()).toEqual({ text: "kept" });
  });

  it("never shows one user what another stored, in either direction (G-15)", () => {
    setStoreUser("user-a");
    const draft = createUserStore("draft-switch", options);
    draft.setState({ text: "A’s secret" });

    setStoreUser("user-b");
    expect(draft.getState()).toEqual({ text: "" });
    draft.setState({ text: "B’s note" });

    setStoreUser("user-a");
    expect(draft.getState()).toEqual({ text: "A’s secret" });
    setStoreUser("user-b");
    expect(draft.getState()).toEqual({ text: "B’s note" });
    expect(stored("gq:user-a:draft-switch")).toEqual({ version: 2, state: { text: "A’s secret" } });
    expect(stored("gq:user-b:draft-switch")).toEqual({ version: 2, state: { text: "B’s note" } });
  });

  it("keeps state in memory only while nobody is signed in", () => {
    const draft = createUserStore("draft-anonymous", options);
    draft.setState({ text: "typed before sign-in" });
    expect(window.localStorage.length).toBe(0);

    setStoreUser("user-a");
    expect(draft.getState()).toEqual({ text: "" });
  });

  it("does nothing when told the same user again", () => {
    setStoreUser("user-a");
    const draft = createUserStore("draft-same-user", options);
    draft.setState({ text: "unsaved edit" });
    // Something else rewrote the key; a repeated call must not reload and lose the edit in memory.
    store("gq:user-a:draft-same-user", { version: 2, state: { text: "other" } });
    setStoreUser("user-a");
    expect(draft.getState()).toEqual({ text: "unsaved edit" });
    expect(getStoreUser()).toBe("user-a");
  });

  it.each([
    ["text that is not JSON", "not-json", "{not json"],
    ["a value that fails the schema", "bad-schema", JSON.stringify({ version: 2, state: { text: 42 } })],
    ["a value with no version", "no-version", JSON.stringify({ state: { text: "x" } })],
    ["a version that is not a whole number", "bad-version", JSON.stringify({ version: 1.5, state: { text: "x" } })],
    ["a bare value", "bare", JSON.stringify("x")],
    ["null", "null", "null"],
    ["an older version with no migration", "unmigrated", JSON.stringify({ version: 1, state: { text: "old" } })],
  ])("discards and deletes %s (G-16)", (_description, slug, raw) => {
    const name = `draft-bad-${slug}`;
    window.localStorage.setItem(`gq:user-a:${name}`, raw);
    setStoreUser("user-a");
    const draft = createUserStore(name, options);
    expect(draft.getState()).toEqual({ text: "" });
    expect(window.localStorage.getItem(`gq:user-a:${name}`)).toBeNull();
  });

  it("leaves data written by a newer build alone until it has something of its own to write", () => {
    store("gq:user-a:draft-newer", { version: 3, state: { text: "from the future", extra: true } });
    setStoreUser("user-a");
    const draft = createUserStore("draft-newer", options);
    expect(draft.getState()).toEqual({ text: "" });
    expect(stored("gq:user-a:draft-newer")).toEqual({ version: 3, state: { text: "from the future", extra: true } });
  });

  it("migrates an older version, validates the result and saves it in the new format", () => {
    const migrate = vi.fn((old: unknown, fromVersion: number) =>
      fromVersion === 1 && typeof old === "string" ? { text: old } : old,
    );
    store("gq:user-a:draft-migrate", { version: 1, state: "from v1" });
    store("gq:user-b:draft-migrate", { version: 1, state: { nope: true } });

    setStoreUser("user-a");
    const draft = createUserStore("draft-migrate", { ...options, migrate });
    expect(draft.getState()).toEqual({ text: "from v1" });
    expect(migrate).toHaveBeenCalledWith("from v1", 1);
    expect(stored("gq:user-a:draft-migrate")).toEqual({ version: 2, state: { text: "from v1" } });

    setStoreUser("user-b");
    expect(draft.getState()).toEqual({ text: "" });
    expect(window.localStorage.getItem("gq:user-b:draft-migrate")).toBeNull();
  });

  it("discards and deletes an older version whose migration throws, instead of failing to load (G-16)", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = new TypeError("Cannot read properties of null");
    store("gq:user-a:draft-migrate-throws", { version: 1, state: null });
    setStoreUser("user-a");

    const draft = createUserStore("draft-migrate-throws", {
      ...options,
      migrate: () => {
        throw failure;
      },
    });

    expect(draft.getState()).toEqual({ text: "" });
    expect(window.localStorage.getItem("gq:user-a:draft-migrate-throws")).toBeNull();
    expect(consoleError).toHaveBeenCalledWith("migrate threw for gq:user-a:draft-migrate-throws; the data was discarded", failure);
    // The store still works for the user.
    draft.setState({ text: "new" });
    expect(stored("gq:user-a:draft-migrate-throws")).toEqual({ version: 2, state: { text: "new" } });
  });

  it("lets the schema fill in a field that an older build did not store", () => {
    interface Preferences {
      compact: boolean;
      density: string;
    }
    store("gq:user-a:preferences", { version: 1, state: { compact: true } });
    setStoreUser("user-a");

    const preferences = createUserStore<Preferences>("preferences", {
      version: 1,
      schema: z.object({ compact: z.boolean(), density: z.string().default("comfortable") }),
      initialState: { compact: false, density: "comfortable" },
    });
    expect(preferences.getState()).toEqual({ compact: true, density: "comfortable" });
  });

  describe("legacy import", () => {
    it("imports pre-rebuild data for the first user who has nothing saved, and saves it", () => {
      const importLegacy = vi.fn(() => ({ text: "from the old app" }));
      setStoreUser("user-a");
      const draft = createUserStore("draft-legacy", { ...options, importLegacy });

      expect(draft.getState()).toEqual({ text: "from the old app" });
      expect(stored("gq:user-a:draft-legacy")).toEqual({ version: 2, state: { text: "from the old app" } });
      expect(importLegacy).toHaveBeenCalledTimes(1);
    });

    it("does not import while nobody is signed in, or for a user who already has data", () => {
      const importLegacy = vi.fn(() => ({ text: "legacy" }));
      store("gq:user-b:draft-legacy-existing", { version: 2, state: { text: "B’s own" } });
      const draft = createUserStore("draft-legacy-existing", { ...options, importLegacy });
      expect(importLegacy).not.toHaveBeenCalled();

      setStoreUser("user-b");
      expect(draft.getState()).toEqual({ text: "B’s own" });
      expect(importLegacy).not.toHaveBeenCalled();
    });

    it("ignores an import that fails the schema, or that finds nothing", () => {
      setStoreUser("user-a");
      const invalid = createUserStore("draft-legacy-invalid", { ...options, importLegacy: () => ({ text: 7 }) });
      const empty = createUserStore("draft-legacy-empty", { ...options, importLegacy: () => undefined });
      expect(invalid.getState()).toEqual({ text: "" });
      expect(empty.getState()).toEqual({ text: "" });
      expect(window.localStorage.getItem("gq:user-a:draft-legacy-invalid")).toBeNull();
      expect(window.localStorage.getItem("gq:user-a:draft-legacy-empty")).toBeNull();
    });

    it("starts from the initial state when the import throws, here and when the user changes (G-16)", () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const failure = new SyntaxError("Unexpected token");
      // The store stays registered and is reloaded by later tests, which should not see it throw.
      let broken = true;
      onTestFinished(() => {
        broken = false;
      });
      setStoreUser("user-a");

      const draft = createUserStore("draft-legacy-throws", {
        ...options,
        importLegacy: () => {
          if (broken) throw failure;
          return undefined;
        },
      });
      expect(draft.getState()).toEqual({ text: "" });
      expect(() => setStoreUser("user-b")).not.toThrow();

      expect(draft.getState()).toEqual({ text: "" });
      expect(window.localStorage.getItem("gq:user-a:draft-legacy-throws")).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        "importLegacy threw for gq:user-b:draft-legacy-throws; the data was discarded",
        failure,
      );
    });
  });

  describe("sign-out", () => {
    it("deletes the user’s data and returns to the initial state", () => {
      setStoreUser("user-a");
      const draft = createUserStore("draft-reset", options);
      draft.setState({ text: "to be cleared" });

      resetUserStores("user-a");

      expect(draft.getState()).toEqual({ text: "" });
      expect(window.localStorage.getItem("gq:user-a:draft-reset")).toBeNull();
      expect(getStoreUser()).toBeNull();
    });

    it("writes nothing more under the signed-out user’s key", () => {
      setStoreUser("user-a");
      const draft = createUserStore("draft-reset-late-write", options);
      draft.setState({ text: "before" });

      resetUserStores("user-a");
      // For example a page saving its draft while it unmounts.
      draft.setState({ text: "written while leaving" });

      expect(window.localStorage.getItem("gq:user-a:draft-reset-late-write")).toBeNull();
    });

    it("keeps the data of stores marked keepOnSignOut, but not in memory", () => {
      setStoreUser("user-a");
      const colours = createUserStore("colours-kept", { ...options, keepOnSignOut: true });
      colours.setState({ text: "CS 135 is blue" });

      resetUserStores("user-a");
      expect(colours.getState()).toEqual({ text: "" });
      expect(stored("gq:user-a:colours-kept")).toEqual({ version: 2, state: { text: "CS 135 is blue" }, keepOnSignOut: true });

      setStoreUser("user-a");
      expect(colours.getState()).toEqual({ text: "CS 135 is blue" });
    });

    it("deletes the keys of stores this page never loaded, unless their data is marked to stay (G-15, D5)", () => {
      // Written in an earlier visit by stores in page chunks that this visit never opened.
      store("gq:user-a:schedule-ui-unloaded", { version: 1, state: { last: 412 } });
      store("gq:user-a:colours-unloaded", { version: 1, state: { "CS 135": 3 }, keepOnSignOut: true });
      window.localStorage.setItem("gq:user-a:broken-unloaded", "{not json");
      store("gq:user-b:schedule-ui-unloaded", { version: 1, state: { last: 7 } });
      store("gq:device:tour-unloaded", { version: 1, state: { seen: true } });
      setStoreUser("user-a");

      resetUserStores("user-a");

      expect(window.localStorage.getItem("gq:user-a:schedule-ui-unloaded")).toBeNull();
      expect(window.localStorage.getItem("gq:user-a:broken-unloaded")).toBeNull();
      expect(stored("gq:user-a:colours-unloaded")).toEqual({ version: 1, state: { "CS 135": 3 }, keepOnSignOut: true });
      expect(stored("gq:user-b:schedule-ui-unloaded")).toEqual({ version: 1, state: { last: 7 } });
      expect(stored("gq:device:tour-unloaded")).toEqual({ version: 1, state: { seen: true } });
    });

    it("follows a loaded store’s own rule over a marker its data no longer matches", () => {
      store("gq:user-a:draft-marker-stale", { version: 2, state: { text: "once kept" }, keepOnSignOut: true });
      setStoreUser("user-a");
      createUserStore("draft-marker-stale", options);

      resetUserStores("user-a");

      expect(window.localStorage.getItem("gq:user-a:draft-marker-stale")).toBeNull();
    });

    it("can clear a user who is no longer the current one, without touching the current user", () => {
      setStoreUser("user-a");
      const draft = createUserStore("draft-reset-other", options);
      draft.setState({ text: "A’s" });
      setStoreUser("user-b");
      draft.setState({ text: "B’s" });

      resetUserStores("user-a");

      expect(window.localStorage.getItem("gq:user-a:draft-reset-other")).toBeNull();
      expect(draft.getState()).toEqual({ text: "B’s" });
      expect(getStoreUser()).toBe("user-b");
    });
  });

  describe("broken storage (G-16)", () => {
    it("keeps working in memory when storage rejects the write", () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      });
      setStoreUser("user-a");
      const draft = createUserStore("draft-full", options);
      expect(() => draft.setState({ text: "still here" })).not.toThrow();
      expect(draft.getState()).toEqual({ text: "still here" });
    });

    it("loads the initial state and keeps working when storage is blocked", () => {
      const blocked = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      });
      try {
        setStoreUser("user-a");
        const draft = createUserStore("draft-blocked", options);
        expect(draft.getState()).toEqual({ text: "" });
        draft.setState({ text: "in memory" });
        expect(draft.getState()).toEqual({ text: "in memory" });
        expect(() => resetUserStores("user-a")).not.toThrow();
      } finally {
        blocked.mockRestore();
      }
    });
  });

  it.each(["", "Draft", "two words", "user:draft", "-draft", "draft-"])("refuses the store name %j", (name) => {
    expect(() => createUserStore(name, options)).toThrow(/lower-case words joined by hyphens/);
  });

  it("refuses a second store with a name in use, so the first is still deleted at sign-out (G-15)", () => {
    setStoreUser("user-a");
    const first = createUserStore("draft-twice", options);
    first.setState({ text: "first" });

    expect(() => createUserStore("draft-twice", options)).toThrow('A store named "draft-twice" already exists.');

    resetUserStores("user-a");
    expect(first.getState()).toEqual({ text: "" });
    expect(window.localStorage.getItem("gq:user-a:draft-twice")).toBeNull();
  });
});

describe("createDeviceStore", () => {
  interface Prefs {
    collapsed: boolean;
  }
  const deviceOptions = {
    version: 1,
    schema: z.object({ collapsed: z.boolean() }),
    initialState: { collapsed: false },
  };

  it("persists under gq:device:<name>, signed in or not", () => {
    const prefs = createDeviceStore<Prefs>("prefs-write", deviceOptions);
    prefs.setState({ collapsed: true });
    expect(stored("gq:device:prefs-write")).toEqual({ version: 1, state: { collapsed: true } });
  });

  it("is not reloaded when the user changes, and survives sign-out", () => {
    store("gq:device:prefs-kept", { version: 1, state: { collapsed: true } });
    const prefs = createDeviceStore<Prefs>("prefs-kept", deviceOptions);
    setStoreUser("user-a");
    resetUserStores("user-a");
    setStoreUser("user-b");
    expect(prefs.getState()).toEqual({ collapsed: true });
    expect(stored("gq:device:prefs-kept")).toEqual({ version: 1, state: { collapsed: true } });
  });

  it("discards a malformed value (G-16)", () => {
    store("gq:device:prefs-bad", { version: 1, state: { collapsed: "yes" } });
    expect(createDeviceStore<Prefs>("prefs-bad", deviceOptions).getState()).toEqual({ collapsed: false });
    expect(window.localStorage.getItem("gq:device:prefs-bad")).toBeNull();
  });

  it("refuses a second device store with a name in use, but not a user store of that name", () => {
    createDeviceStore<Prefs>("prefs-twice", deviceOptions);
    expect(() => createDeviceStore<Prefs>("prefs-twice", deviceOptions)).toThrow('A store named "prefs-twice" already exists.');
    // The user store's keys are gq:<userId>:prefs-twice, never gq:device:prefs-twice.
    expect(() => createUserStore("prefs-twice", options)).not.toThrow();
  });

  it.each(["", "Prefs", "device:prefs"])("refuses the store name %j", (name) => {
    expect(() => createDeviceStore<Prefs>(name, deviceOptions)).toThrow(/lower-case words joined by hyphens/);
  });

  it("imports legacy data when nothing is saved, and saves it", () => {
    const prefs = createDeviceStore<Prefs>("prefs-legacy", { ...deviceOptions, importLegacy: () => ({ collapsed: true }) });
    expect(prefs.getState()).toEqual({ collapsed: true });
    expect(stored("gq:device:prefs-legacy")).toEqual({ version: 1, state: { collapsed: true } });
  });
});
