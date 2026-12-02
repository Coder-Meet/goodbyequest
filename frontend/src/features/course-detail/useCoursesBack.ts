import { useCallback, useContext } from "react";
import { type Location, useLocation, useNavigate } from "react-router-dom";
import { routes } from "@/app/routes";
import { InAppHistoryContext } from "@/shell/inAppHistory";

/**
 * What a course page opened from another course page carries in its history entry: the entry of the
 * first course page in the run, and how many course pages were opened after it. Browser Back and
 * Forward keep it, so it stays right whichever way the student moves.
 */
export interface CourseTrail {
  firstKey: string;
  hops: number;
}

function trailOf(state: unknown): CourseTrail | null {
  if (typeof state !== "object" || state === null || !("firstKey" in state) || !("hops" in state)) return null;
  const { firstKey, hops } = state;
  return typeof firstKey === "string" && typeof hops === "number" && Number.isInteger(hops) && hops > 0 ? { firstKey, hops } : null;
}

export interface CoursesBack {
  /** The head's "Courses" control. */
  back: () => void;
  /** The history state for a link from this course page to another one. */
  nextCourse: CourseTrail;
}

/**
 * "Courses" on a course page (CD-05). When the run of course pages was entered from inside the app
 * (in practice from the explorer, whose search lives in its address), it goes back past every course
 * page of the run to that entry, so the explorer comes back as the student left it. When the run was
 * opened straight from a link, it opens the explorer.
 */
export function useCoursesBack(): CoursesBack {
  const navigate = useNavigate();
  // The router types a history entry's state as `any`; here it is read as the unknown it is.
  const location: Location<unknown> = useLocation();
  const { key, state } = location;
  const history = useContext(InAppHistoryContext);
  const trail = trailOf(state);
  const firstKey = trail?.firstKey ?? key;
  const hops = trail?.hops ?? 0;

  const back = useCallback(() => {
    // Asked when pressed: the app records each entry after it renders.
    if (history.hasInAppEntryBefore(firstKey)) navigate(-(hops + 1));
    else navigate(routes.courses());
  }, [history, firstKey, hops, navigate]);

  return { back, nextCourse: { firstKey, hops: hops + 1 } };
}
