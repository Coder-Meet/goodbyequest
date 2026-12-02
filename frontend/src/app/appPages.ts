/**
 * The /app pages' code, each as its own chunk. Kept apart from `pages.ts` so the first load of "/"
 * holds one dynamic import of this module instead of one per page: Vite writes each lazy import's
 * preload list (every file a page needs) into the module that makes it, and with every page built
 * those lists alone were about a kilobyte of the 120 kB first load (map 5.13).
 */
export const appPageLoaders = {
  chat: () => import("@/features/chat/ChatPage"),
  schedule: () => import("@/features/schedule/SchedulePage"),
  courses: () => import("@/features/courses/CoursesPage"),
  courseDetail: () => import("@/features/course-detail/CourseDetailPage"),
  professor: () => import("@/features/professors/ProfessorPage"),
  watchlist: () => import("@/features/watchlist/WatchlistPage"),
  settings: () => import("@/features/settings/SettingsPage"),
};
