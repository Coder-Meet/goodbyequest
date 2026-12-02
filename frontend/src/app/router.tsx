import { Navigate, type RouteObject, useLocation } from "react-router-dom";
import { IS_DEMO } from "@/config/env";
import { FullPageLoader } from "./FullPageLoader";
import { NotFoundPage } from "./NotFoundPage";
import { type PageLoaders, pageLoaders } from "./pages";
import { RootLayout } from "./RootLayout";
import { RootRouteError, RouteError } from "./RouteError";
import { routes } from "./routes";
import { titleHandle } from "./titles";

// Redirects replace the history entry. If they pushed one, Back would return to the redirecting
// URL and bounce the user straight forward again.

/** For the old Clerk paths. The query string is kept so `?redirect=` survives. */
function RedirectToAuth() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: routes.auth(), search }} replace />;
}

const PAGE_NOT_FOUND = titleHandle("Page not found");

// Both conditions are build-time constants, so a production bundle has neither the route nor the page.
const galleryRoutes: RouteObject[] =
  import.meta.env.DEV || IS_DEMO
    ? [
        {
          path: routes.gallery(),
          lazy: () => import("@/components/gallery/GalleryPage"),
          handle: titleHandle("Component gallery"),
        },
      ]
    : [];

/**
 * The route table (FRONTEND-MAP 5.9). Every page is a lazy chunk that exports `Component`; tests
 * pass their own loaders to make one page fail. Route titles live in each route's `handle` (G-04).
 */
export function createAppRoutes(pages: PageLoaders = pageLoaders): RouteObject[] {
  return [
    {
      element: <RootLayout />,
      // Outside the shell: the full crash screen.
      errorElement: <RootRouteError />,
      HydrateFallback: FullPageLoader,
      children: [
        { path: "/", lazy: pages.landing },
        { path: "/auth", lazy: pages.auth, handle: titleHandle("Sign in") },
        { path: "/sign-in/*", element: <RedirectToAuth /> },
        { path: "/sign-up/*", element: <RedirectToAuth /> },
        {
          path: "/app",
          // Lazy like the pages: the landing and sign-in pages never download the shell.
          lazy: () => import("@/shell/AppRoute"),
          children: [
            {
              // Pathless, so a failing page is replaced inside the shell and the navigation stays usable.
              errorElement: <RouteError />,
              children: [
                { index: true, element: <Navigate to={routes.chat()} replace /> },
                // One route for both URLs, so opening a thread does not remount the page.
                { path: "chat/:threadId?", lazy: pages.chat, handle: titleHandle("AI Chat") },
                { path: "schedule", lazy: pages.schedule, handle: titleHandle("Schedule") },
                { path: "courses", lazy: pages.courses, handle: titleHandle("Courses") },
                {
                  path: "courses/:courseId",
                  lazy: pages.courseDetail,
                  // The URL already holds the course code ("CS 135"), so the tab is right before the page loads.
                  handle: titleHandle("Course", "courseId"),
                },
                { path: "professors/:professorId", lazy: pages.professor, handle: titleHandle("Professor") },
                { path: "watchlist", lazy: pages.watchlist, handle: titleHandle("Watchlist") },
                { path: "settings", lazy: pages.settings, handle: titleHandle("Settings") },
                { path: "*", element: <NotFoundPage home="app" />, handle: PAGE_NOT_FOUND },
              ],
            },
          ],
        },
        ...galleryRoutes,
        { path: "*", element: <NotFoundPage home="site" />, handle: PAGE_NOT_FOUND },
      ],
    },
  ];
}

export const appRoutes: RouteObject[] = createAppRoutes();

/** React Router 7 behaviours, opted into now. `v7_partialHydration` is what makes `HydrateFallback` work. */
export const routerFutureFlags = {
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_relativeSplatPath: true,
  v7_skipActionErrorRevalidation: true,
} as const;
