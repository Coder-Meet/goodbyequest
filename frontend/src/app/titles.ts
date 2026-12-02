import type { UIMatch } from "react-router-dom";
import { brand } from "@/content/brand";

/** What a route puts in its `handle` to name its page in the browser tab (G-04). */
interface TitleHandle {
  title: string;
  /** A route parameter whose value names the page better, such as the course code. */
  fromParam?: string;
}

export function titleHandle(title: string, fromParam?: string): TitleHandle {
  return fromParam === undefined ? { title } : { title, fromParam };
}

/** "Courses · GoodbyeQuest". Without a page title (the landing page): the site's full title, as in index.html. */
export function formatDocumentTitle(pageTitle: string | null): string {
  return pageTitle === null ? `${brand.name} · ${brand.tagline}` : `${pageTitle} · ${brand.name}`;
}

/** Reads a match's title handle. Handles are untyped in React Router, so the shape is checked here. */
function titleOf({ handle, params }: UIMatch): string | null {
  if (typeof handle !== "object" || handle === null || !("title" in handle) || typeof handle.title !== "string") {
    return null;
  }
  if ("fromParam" in handle && typeof handle.fromParam === "string") {
    const value = params[handle.fromParam]?.trim();
    if (value) return value;
  }
  return handle.title;
}

/** The title of the deepest matched route that has one. */
export function titleFromMatches(matches: readonly UIMatch[]): string | null {
  for (const match of [...matches].reverse()) {
    const title = titleOf(match);
    if (title !== null) return title;
  }
  return null;
}
