import { useCallback, useContext } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { InAppHistoryContext } from "./inAppHistory";

/**
 * "Back" for pages a student can reach both from inside the app and straight from a link (course
 * detail, professor). Returns to the previous page when that page is part of the app; otherwise
 * opens `fallback`, so the control never leaves the site or does nothing.
 */
export function useBackTo(fallback: string): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  const history = useContext(InAppHistoryContext);

  return useCallback(() => {
    if (history.hasInAppEntryBefore(key)) navigate(-1);
    else navigate(fallback);
  }, [history, key, navigate, fallback]);
}
