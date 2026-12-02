import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useNavigation } from "react-router-dom";

/**
 * For work that ends after a wait (a thread created, a send that failed): whether this page is still
 * mounted and the app is not already on its way to another page. A data router's `navigate` still
 * works after the page unmounts, so without this a late result would pull the student out of
 * wherever they went.
 */
export function useStillHere(): () => boolean {
  const mounted = useRef(false);
  const idle = useNavigation().state === "idle";
  const latestIdle = useRef(idle);
  useLayoutEffect(() => {
    latestIdle.current = idle;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current && latestIdle.current, []);
}
