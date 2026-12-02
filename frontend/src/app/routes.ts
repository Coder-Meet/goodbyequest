/**
 * Every in-app URL is built here, so a path is spelled once and ids are encoded exactly once.
 * The patterns these match are declared in router.tsx.
 */
export const routes = {
  landing: () => "/",
  /** `redirect` is the in-app path to open after sign-in. */
  auth: (redirect?: string) => (redirect === undefined ? "/auth" : `/auth?redirect=${encodeURIComponent(redirect)}`),
  app: () => "/app",
  chat: () => "/app/chat",
  chatThread: (threadId: number) => `/app/chat/${threadId}`,
  schedule: (scheduleId?: number) => (scheduleId === undefined ? "/app/schedule" : `/app/schedule?schedule=${scheduleId}`),
  courses: () => "/app/courses",
  /** `courseId` is the plain course code ("CS 135"). */
  course: (courseId: string) => `/app/courses/${encodeURIComponent(courseId)}`,
  professor: (professorId: number) => `/app/professors/${professorId}`,
  watchlist: () => "/app/watchlist",
  settings: () => "/app/settings",
  /** Exists in development and demo builds only. */
  gallery: () => "/__gallery",
} as const;
