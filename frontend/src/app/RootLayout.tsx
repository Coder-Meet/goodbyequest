import { Outlet } from "react-router-dom";
import { InAppHistoryContext, useRecordInAppHistory } from "@/shell/inAppHistory";
import { DocumentTitle } from "./DocumentTitle";

/** The element of the top route: what every page needs from the router, around the page itself. */
export function RootLayout() {
  const history = useRecordInAppHistory();
  return (
    <InAppHistoryContext.Provider value={history}>
      <DocumentTitle />
      <Outlet />
    </InAppHistoryContext.Provider>
  );
}
