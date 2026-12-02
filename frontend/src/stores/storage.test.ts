import { describe, expect, it, vi } from "vitest";
import { safeSessionStorage, safeStorage } from "./storage";

function blockStorage(name: "QuotaExceededError" | "SecurityError") {
  return vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage is not available.", name);
  });
}

describe("safeStorage", () => {
  it("reads back what it wrote, and reports the write as stored", () => {
    expect(safeStorage.set("gq:test", "value")).toBe(true);
    expect(safeStorage.get("gq:test")).toBe("value");
    expect(window.localStorage.getItem("gq:test")).toBe("value");
  });

  it("returns null for a key that is not there", () => {
    expect(safeStorage.get("gq:missing")).toBeNull();
  });

  it("removes a key and lists the ones that remain", () => {
    safeStorage.set("gq:a", "1");
    safeStorage.set("gq:b", "2");
    safeStorage.set("gq:c", "3");
    safeStorage.remove("gq:a");
    expect(safeStorage.keys().sort()).toEqual(["gq:b", "gq:c"]);
  });

  it("round-trips JSON and tells a missing key from an unreadable one", () => {
    expect(safeStorage.setJson("gq:json", { a: [1, "two", null] })).toBe(true);
    expect(safeStorage.getJson("gq:json")).toEqual({ kind: "value", value: { a: [1, "two", null] } });
    expect(safeStorage.getJson("gq:none")).toEqual({ kind: "missing" });
    window.localStorage.setItem("gq:broken", "{not json");
    expect(safeStorage.getJson("gq:broken")).toEqual({ kind: "unreadable" });
  });

  it("refuses values JSON cannot hold instead of throwing (G-16)", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(safeStorage.setJson("gq:cyclic", cyclic)).toBe(false);
    expect(safeStorage.setJson("gq:bigint", 1n)).toBe(false);
    expect(safeStorage.setJson("gq:function", () => undefined)).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it("reports a failed write instead of throwing when storage is full (G-16)", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    expect(safeStorage.set("gq:test", "value")).toBe(false);
    expect(safeStorage.setJson("gq:test", { value: 1 })).toBe(false);
  });

  it("reads as empty when reading itself throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    expect(safeStorage.get("gq:test")).toBeNull();
    expect(safeStorage.getJson("gq:test")).toEqual({ kind: "missing" });
  });

  it.each(["SecurityError", "QuotaExceededError"] as const)(
    "behaves as empty storage when the browser blocks access altogether (%s) (G-16)",
    (name) => {
      window.localStorage.setItem("gq:test", "kept");
      const blocked = blockStorage(name);
      try {
        expect(safeStorage.get("gq:test")).toBeNull();
        expect(safeStorage.set("gq:test", "value")).toBe(false);
        expect(safeStorage.getJson("gq:test")).toEqual({ kind: "missing" });
        expect(safeStorage.setJson("gq:test", 1)).toBe(false);
        expect(safeStorage.keys()).toEqual([]);
        expect(() => safeStorage.remove("gq:test")).not.toThrow();
      } finally {
        // Restored here, not by the runner, because the shared afterEach hook clears real storage.
        blocked.mockRestore();
      }
      expect(window.localStorage.getItem("gq:test")).toBe("kept");
    },
  );

  it("treats storage that the browser reports as null as unavailable", () => {
    // Firefox with storage switched off returns null here, which the DOM types do not allow for.
    const missing = vi.spyOn(window, "localStorage", "get").mockReturnValue(null as unknown as Storage);
    try {
      expect(safeStorage.get("gq:test")).toBeNull();
      expect(safeStorage.set("gq:test", "value")).toBe(false);
      expect(safeStorage.keys()).toEqual([]);
    } finally {
      missing.mockRestore();
    }
  });
});

describe("safeSessionStorage", () => {
  it("keeps session storage apart from local storage", () => {
    expect(safeSessionStorage.set("gq:scenario", "busy-term")).toBe(true);
    expect(safeSessionStorage.get("gq:scenario")).toBe("busy-term");
    expect(window.sessionStorage.getItem("gq:scenario")).toBe("busy-term");
    expect(safeStorage.get("gq:scenario")).toBeNull();
    safeSessionStorage.remove("gq:scenario");
    expect(window.sessionStorage.getItem("gq:scenario")).toBeNull();
  });

  it("behaves as empty storage when the browser blocks session storage (G-16)", () => {
    window.sessionStorage.setItem("gq:scenario", "kept");
    const blocked = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    try {
      expect(safeSessionStorage.get("gq:scenario")).toBeNull();
      expect(safeSessionStorage.set("gq:scenario", "value")).toBe(false);
      expect(safeSessionStorage.keys()).toEqual([]);
      expect(() => safeSessionStorage.remove("gq:scenario")).not.toThrow();
    } finally {
      blocked.mockRestore();
    }
    expect(window.sessionStorage.getItem("gq:scenario")).toBe("kept");
  });
});
