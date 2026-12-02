import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LINKED_QUERY, scrollProgress, stepAt, useScrollStep } from "./useScrollStep";

describe("stepAt", () => {
  it("changes state at a third and two thirds of the way through (DESIGN-SPEC h)", () => {
    expect([0, 0.32, 1 / 3, 0.5, 0.66, 2 / 3, 1].map(stepAt)).toEqual([1, 1, 2, 2, 2, 3, 3]);
  });
});

describe("scrollProgress", () => {
  it("runs from 0, the section’s top at the window’s, to 1, its end at the window’s bottom", () => {
    expect(scrollProgress(100, 2600, 900)).toBe(0);
    expect(scrollProgress(-850, 2600, 900)).toBe(0.5);
    expect(scrollProgress(-5000, 2600, 900)).toBe(1);
  });

  it("is at the end when the section is no taller than the window", () => {
    expect(scrollProgress(0, 800, 900)).toBe(1);
  });
});

/**
 * matchMedia whose answer to the scroll-linked query can change mid-visit, as when the window is
 * narrowed or reduced motion is turned on: `setLinked` flips it and tells every listener.
 */
function stubMedia(linked: boolean) {
  const state = { linked };
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return state.linked && query === LINKED_QUERY;
    },
    media: query,
    addEventListener: (_type: "change", listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: "change", listener: () => void) => listeners.delete(listener),
  }));
  return {
    setLinked(next: boolean) {
      state.linked = next;
      for (const listener of listeners) listener();
    },
  };
}

/** requestAnimationFrame held by the test: frames run only when it runs them. */
function stubFrames() {
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    next += 1;
    frames.set(next, callback);
    return next;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  return {
    get pending() {
      return frames.size;
    },
    runAll() {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(0);
    },
  };
}

/** A section whose top sits `top` px from the top of an 800px window, 2400px tall. */
function sectionAt(top: { value: number }) {
  const element = document.createElement("section");
  element.getBoundingClientRect = () => new DOMRect(0, top.value, 1200, 2400);
  return element;
}

describe("useScrollStep", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the proposal, step 2, unpinned, on a narrow screen or with reduced motion", () => {
    stubMedia(false);
    const { result } = renderHook(() => useScrollStep(sectionAt({ value: 0 })));
    expect(result.current).toEqual({ step: 2, linked: false, settled: false });
  });

  it("shows its first reading at once, and lets the states crossfade only two frames later", () => {
    stubMedia(true);
    vi.stubGlobal("innerHeight", 800);
    const frames = stubFrames();
    const section = sectionAt({ value: -1500 });
    const { result } = renderHook(() => useScrollStep(section));
    // Read before the first paint: no frame passes between mounting and step 3.
    expect(result.current).toEqual({ step: 3, linked: true, settled: false });

    act(() => frames.runAll());
    expect(result.current.settled).toBe(false);
    act(() => frames.runAll());
    expect(result.current).toEqual({ step: 3, linked: true, settled: true });
  });

  it("follows the scroll on a wide screen with motion allowed, once a frame", () => {
    stubMedia(true);
    vi.stubGlobal("innerHeight", 800);
    const frames = stubFrames();
    const top = { value: 0 };
    const section = sectionAt(top);

    const { result } = renderHook(() => useScrollStep(section));
    expect(result.current).toEqual({ step: 1, linked: true, settled: false });
    act(() => frames.runAll());
    act(() => frames.runAll());

    top.value = -800;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
    });
    expect(frames.pending).toBe(1);
    act(() => frames.runAll());
    expect(result.current.step).toBe(2);

    top.value = -1500;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    act(() => frames.runAll());
    expect(result.current.step).toBe(3);
  });

  it("falls back to the proposal when the screen stops qualifying mid-visit, and stops measuring", () => {
    const media = stubMedia(true);
    vi.stubGlobal("innerHeight", 800);
    const frames = stubFrames();
    const section = sectionAt({ value: -1500 });
    const { result } = renderHook(() => useScrollStep(section));
    act(() => frames.runAll());
    act(() => frames.runAll());
    expect(result.current).toEqual({ step: 3, linked: true, settled: true });

    act(() => media.setLinked(false));

    expect(result.current).toEqual({ step: 2, linked: false, settled: false });
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(frames.pending).toBe(0);
  });

  it("stops listening when it unmounts, and drops a frame it had asked for", () => {
    stubMedia(true);
    vi.stubGlobal("innerHeight", 800);
    const frames = stubFrames();
    const { unmount } = renderHook(() => useScrollStep(sectionAt({ value: 0 })));
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    // The scroll's reading, and the first of the two frames before the section settles.
    expect(frames.pending).toBe(2);

    unmount();

    expect(frames.pending).toBe(0);
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("resize"));
    expect(frames.pending).toBe(0);
  });
});
