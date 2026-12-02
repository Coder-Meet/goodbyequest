import { createContext, useEffect, useState } from "react";
import { NavigationType, useLocation, useNavigationType } from "react-router-dom";

/**
 * Which history entries have a page of this app right before them, so "Back" can tell going back
 * within the app from leaving it. The browser does not say what the previous entry is, so this is
 * learnt from the navigations made since the page loaded.
 */
interface InAppHistory {
  record: (action: NavigationType, locationKey: string) => void;
  hasInAppEntryBefore: (locationKey: string) => boolean;
}

export function createInAppHistory(): InAppHistory {
  const withInAppEntryBefore = new Set<string>();
  let currentKey: string | null = null;

  return {
    record(action, locationKey) {
      if (currentKey !== null) {
        // A push puts the new entry right after the current page. A replace (a redirect, or a
        // page updating its query string) inherits whatever was before the entry it replaced.
        if (action === NavigationType.Push) withInAppEntryBefore.add(locationKey);
        if (action === NavigationType.Replace && withInAppEntryBefore.has(currentKey)) withInAppEntryBefore.add(locationKey);
      }
      currentKey = locationKey;
    },
    hasInAppEntryBefore: (locationKey) => withInAppEntryBefore.has(locationKey),
  };
}

/** Knows nothing, so "Back" always uses its fallback. The default outside the app's root layout. */
const nothingRecorded: InAppHistory = {
  record: () => undefined,
  hasInAppEntryBefore: () => false,
};

export const InAppHistoryContext = createContext<InAppHistory>(nothingRecorded);

/** Records every navigation. The root layout calls this once and provides the result to the app. */
export function useRecordInAppHistory(): InAppHistory {
  const [history] = useState(createInAppHistory);
  const { key } = useLocation();
  const action = useNavigationType();
  useEffect(() => {
    history.record(action, key);
  }, [history, action, key]);
  return history;
}
