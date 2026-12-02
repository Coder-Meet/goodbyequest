import { afterEach, describe, expect, it, vi } from "vitest";
import { withTabLock } from "./locks";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("withTabLock", () => {
  it("holds the named Web Lock while the task runs", async () => {
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => task());
    vi.stubGlobal("navigator", { ...navigator, locks: { request } });
    await expect(withTabLock("goodbyequest:test", () => Promise.resolve(7))).resolves.toBe(7);
    expect(request).toHaveBeenCalledWith("goodbyequest:test", expect.any(Function));
  });

  it("runs the task directly where the browser has no Web Locks", async () => {
    expect("locks" in navigator).toBe(false);
    await expect(withTabLock("goodbyequest:test", () => Promise.resolve("ran"))).resolves.toBe("ran");
  });
});
