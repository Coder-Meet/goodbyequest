import type { LazyRouteFunction, RouteObject } from "react-router-dom";

type PageName =
  | "landing"
  | "auth"
  | "chat"
  | "schedule"
  | "courses"
  | "courseDetail"
  | "professor"
  | "watchlist"
  | "settings";

export type PageLoaders = Readonly<Record<PageName, LazyRouteFunction<RouteObject>>>;

type AppPageName = Exclude<PageName, "landing" | "auth">;

/** An /app page, loaded through `appPages.ts`, which holds the page's own import. */
const appPage =
  (name: AppPageName): LazyRouteFunction<RouteObject> =>
  () =>
    import("./appPages").then(({ appPageLoaders }) => appPageLoaders[name]());

/**
 * Each page's code, as its own chunk. The router loads a page when it is opened; the navigation
 * calls the same function on hover or focus to fetch it ahead of the click.
 */
export const pageLoaders = {
  landing: () => import("@/features/landing/LandingPage"),
  auth: () => import("@/features/auth-page/AuthPage"),
  chat: appPage("chat"),
  schedule: appPage("schedule"),
  courses: appPage("courses"),
  courseDetail: appPage("courseDetail"),
  professor: appPage("professor"),
  watchlist: appPage("watchlist"),
  settings: appPage("settings"),
} satisfies PageLoaders;
