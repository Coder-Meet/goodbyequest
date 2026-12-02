import { describe, expect, it } from "vitest";
import { createLimiter } from "./limiter";
import { deferred } from "./testing";

describe("createLimiter", () => {
  it("runs at most the limit at once, the rest in the order they asked", async () => {
    const limiter = createLimiter(2);
    const started: number[] = [];
    const gates = Array.from({ length: 4 }, () => deferred<void>());
    const runs = gates.map((gate, index) =>
      limiter.run(async () => {
        started.push(index);
        await gate.promise;
        return index;
      }),
    );

    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    gates[1]?.resolve();
    await runs[1];
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    for (const gate of gates) gate.resolve();
    await expect(Promise.all(runs)).resolves.toEqual([0, 1, 2, 3]);
  });

  it("frees the slot when a task fails", async () => {
    const limiter = createLimiter(1);
    await expect(limiter.run(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(limiter.run(() => Promise.resolve("next"))).resolves.toBe("next");
  });

  it("drops a waiting task whose caller gave up, and never starts it", async () => {
    const limiter = createLimiter(1);
    const gate = deferred<void>();
    const first = limiter.run(() => gate.promise);
    const controller = new AbortController();
    let started = false;
    const waiting = limiter.run(() => {
      started = true;
      return Promise.resolve();
    }, controller.signal);

    controller.abort();
    await expect(waiting).rejects.toMatchObject({ kind: "aborted" });
    gate.resolve();
    await first;
    await expect(limiter.run(() => Promise.resolve("free"))).resolves.toBe("free");
    expect(started).toBe(false);
  });

  it("refuses a task whose caller has already given up", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(createLimiter(1).run(() => Promise.resolve(), controller.signal)).rejects.toMatchObject({ kind: "aborted" });
  });
});
