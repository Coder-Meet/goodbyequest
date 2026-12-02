/**
 * A stand-in for IntersectionObserver, so a test decides what is in view. jsdom has none, and without
 * one the explorer counts everything as in view. Only tests import this.
 */
import { act } from "@testing-library/react";
import { onTestFinished } from "vitest";

interface Observed {
  observer: FakeIntersectionObserver;
  element: Element;
}

const observed: Observed[] = [];
const created: FakeIntersectionObserver[] = [];

class FakeIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly thresholds: readonly number[] = [0];
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.callback = callback;
    this.root = options.root ?? null;
    this.rootMargin = options.rootMargin ?? "0px";
    created.push(this);
  }

  observe(element: Element): void {
    observed.push({ observer: this, element });
  }

  unobserve(element: Element): void {
    const index = observed.findIndex((entry) => entry.observer === this && entry.element === element);
    if (index >= 0) observed.splice(index, 1);
  }

  disconnect(): void {
    for (let index = observed.length - 1; index >= 0; index -= 1) {
      if (observed[index]?.observer === this) observed.splice(index, 1);
    }
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  report(element: Element, isIntersecting: boolean): void {
    const rect = element.getBoundingClientRect();
    const entry: IntersectionObserverEntry = {
      target: element,
      isIntersecting,
      intersectionRatio: isIntersecting ? 1 : 0,
      boundingClientRect: rect,
      intersectionRect: rect,
      rootBounds: null,
      time: performance.now(),
    };
    this.callback([entry], this);
  }
}

export interface FakeViewport {
  /** Reports each element as having come into view. */
  show: (...elements: Element[]) => void;
  hide: (...elements: Element[]) => void;
  /** The elements being watched now. */
  watched: () => Element[];
  /** Every observer the code created, with the root and margin it asked for. */
  observers: () => readonly FakeIntersectionObserver[];
  /** The observer watching `element` now, if any. */
  observerOf: (element: Element) => FakeIntersectionObserver | undefined;
}

/**
 * Installs the stand-in for the rest of the test. Nothing is in view until a test says so. Put back by
 * hand rather than with `vi.unstubAllGlobals()`, which would also take away setup.ts's `matchMedia`.
 */
export function installFakeViewport(): FakeViewport {
  observed.length = 0;
  created.length = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  Object.defineProperty(globalThis, "IntersectionObserver", { value: FakeIntersectionObserver, configurable: true, writable: true });
  onTestFinished(() => {
    if (original === undefined) Reflect.deleteProperty(globalThis, "IntersectionObserver");
    else Object.defineProperty(globalThis, "IntersectionObserver", original);
    observed.length = 0;
    created.length = 0;
  });
  const report = (elements: Element[], visible: boolean) =>
    act(() => {
      for (const element of elements) {
        for (const entry of observed.filter((candidate) => candidate.element === element)) entry.observer.report(element, visible);
      }
    });
  return {
    show: (...elements) => report(elements, true),
    hide: (...elements) => report(elements, false),
    watched: () => observed.map((entry) => entry.element),
    observers: () => created,
    observerOf: (element) => observed.find((entry) => entry.element === element)?.observer,
  };
}
