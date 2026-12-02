/**
 * Opens the explorer in the whole app (the real router, shell, data layer and demo backend) with a
 * test-controlled viewport, and records what it asks the backend. Only tests import this.
 */
import { screen } from "@testing-library/react";
import { http, type HttpResponseResolver } from "msw";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import { renderWithProviders, type RenderWithProvidersOptions, type RenderWithProvidersResult } from "@/test/render";
import { server } from "@/test/server";
import { forgetExplorerPlaces } from "../lib/explorerMemory";
import { type FakeViewport, installFakeViewport } from "./visibility";

export interface OpenExplorer extends RenderWithProvidersResult {
  viewport: FakeViewport;
}

export async function openExplorer(options: RenderWithProvidersOptions = {}): Promise<OpenExplorer> {
  forgetExplorerPlaces();
  const viewport = installFakeViewport();
  const page = renderWithProviders({ route: "/app/courses", ...options });
  await screen.findByRole("heading", { level: 1, name: "Courses" });
  return { ...page, viewport };
}

/** The query string of every request to `path` the app starts from now on, in order. */
export function recordQueries(path: RegExp): URLSearchParams[] {
  const seen: URLSearchParams[] = [];
  const record = ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    if (path.test(url.pathname)) seen.push(url.searchParams);
  };
  server.events.on("request:start", record);
  onTestFinished(() => {
    server.events.removeListener("request:start", record);
  });
  return seen;
}

export const SEARCH_PATH = /^\/api\/courses\/search$/;
export const SECTIONS_PATH = /^\/api\/courses\/[^/]+\/sections$/;

/** A course's row in the results, by its code. */
export const rowFor = (code: string) => screen.getByRole("article", { name: new RegExp(`^${code} `) });
export const findRowFor = (code: string) => screen.findByRole("article", { name: new RegExp(`^${code} `) });

/** The codes of the rows on screen, in order, read from each row's heading ("CS 341 Algorithms"). */
export const rowCodes = () => screen.queryAllByRole("article").map((row) => /^\S+ \S+/.exec(row.querySelector("h2")?.textContent ?? "")?.[0] ?? "");

export interface Gate {
  /** Lets every held request through to the demo backend. */
  open: () => void;
  /** How many requests are being held now. */
  held: () => number;
  /** The most held at once. */
  mostAtOnce: () => number;
}

/**
 * Holds requests to a route matched by `matches` until `open()`, then hands them to the demo backend
 * (a resolver that returns nothing passes the request on).
 */
export function holdRequests(route: string, matches: (request: Request) => boolean = () => true): Gate {
  const waiting: (() => void)[] = [];
  let opened = false;
  let held = 0;
  let most = 0;
  const resolver: HttpResponseResolver = async ({ request }) => {
    if (opened || !matches(request)) return undefined;
    held += 1;
    most = Math.max(most, held);
    await new Promise<void>((release) => waiting.push(release));
    held -= 1;
    return undefined;
  };
  server.use(http.get(route, resolver));
  return {
    open: () => {
      opened = true;
      for (const release of waiting.splice(0)) release();
    },
    held: () => held,
    mostAtOnce: () => most,
  };
}

/** Radix Select scrolls its list and captures the pointer, which jsdom does not implement. Call at the top of a file. */
export function fillJsdomGapsForSelect(): void {
  const names = ["scrollIntoView", "hasPointerCapture", "releasePointerCapture"] as const;
  const originals = names.map((name) => [name, Object.getOwnPropertyDescriptor(Element.prototype, name)] as const);
  beforeAll(() => {
    for (const name of names) {
      Object.defineProperty(Element.prototype, name, { configurable: true, writable: true, value: name === "hasPointerCapture" ? () => false : () => undefined });
    }
  });
  afterAll(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor === undefined) Reflect.deleteProperty(Element.prototype, name);
      else Object.defineProperty(Element.prototype, name, descriptor);
    }
  });
}

/** The toolbar's count: "166 courses · no filters". */
export const resultCount = () =>
  screen.getByText(
    (_, element) => element?.tagName === "P" && element.getAttribute("role") === "status" && /^(–|[\d,]+) courses?( · .+)?$/.test(element.textContent ?? ""),
  );

/**
 * Loads the explorer's page module before a file's first test, so that test does not spend its time
 * budget on the first import of the page and the course kit while the runner is busy with other files.
 */
export function preloadExplorer(): void {
  beforeAll(async () => {
    await import("../CoursesPage");
  }, 30_000);
}
