import { useEffect, useState } from "react";
import { createVisibilityWatcher, type VisibilityWatcher } from "./lib/scrollRoot";

/** One shared watcher for the lifetime of the component that owns it. */
export function useVisibilityWatcher(rootMargin: string): VisibilityWatcher {
  const [watcher] = useState(() => createVisibilityWatcher(rootMargin));
  useEffect(() => () => watcher.disconnect(), [watcher]);
  return watcher;
}

/**
 * Whether the element given to `ref` is in view, as `watcher` sees it: false until it has been seen,
 * and false again once the element is gone, so a new element never inherits an old answer.
 */
export function useVisible<E extends Element>(watcher: VisibilityWatcher): { ref: (element: E | null) => void; visible: boolean; element: E | null } {
  const [element, setElement] = useState<E | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (element === null) {
      setVisible(false);
      return;
    }
    return watcher.watch(element, setVisible);
  }, [element, watcher]);
  return { ref: setElement, visible, element };
}
