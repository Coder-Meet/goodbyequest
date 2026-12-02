import { useEffect } from "react";
import { useMatches } from "react-router-dom";
import { formatDocumentTitle, titleFromMatches } from "./titles";
import { useDocumentTitleOverride } from "./useDocumentTitle";

/** Keeps the browser tab's title in step with the page (G-04). Renders nothing. */
export function DocumentTitle(): null {
  const routeTitle = titleFromMatches(useMatches());
  const override = useDocumentTitleOverride();
  const title = formatDocumentTitle(override ?? routeTitle);

  useEffect(() => {
    document.title = title;
  }, [title]);

  return null;
}
