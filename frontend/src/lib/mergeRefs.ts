import type { MutableRefObject, Ref, RefCallback } from "react";

/** One ref callback that hands the element to every ref given (a forwarded ref and a local one). */
export function mergeRefs<T>(...refs: (Ref<T> | undefined)[]): RefCallback<T> {
  return (element) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(element);
      // React types an object ref's `current` as read-only for the code that receives it; the code
      // that attaches it (this) is the one place meant to write it.
      else if (ref) (ref as MutableRefObject<T | null>).current = element;
    }
  };
}
