import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router-dom";
import { type BootOptions, bootScreen } from "@/app/boot";
import { RootErrorBoundary } from "@/app/RootErrorBoundary";
import { appRoutes, routerFutureFlags } from "@/app/router";
import { createClerkAuthProvider } from "@/auth/clerk/ClerkAuthProvider";
import { IS_DEMO, readEnv } from "@/config/env";
import "@/styles/base.css";

let startDemo: BootOptions["startDemo"] = null;
// IS_DEMO is a build-time constant. Outside a demo build this statement, and with it every demo
// module, is removed from the bundle; scripts/check-no-demo.mjs fails the build if it is not.
// (Keep it an `if` statement: the bundler did not drop the same import written as a ternary.)
if (IS_DEMO) {
  startDemo = () => import("./demo/start").then((demo) => demo.startDemo());
}

const container = document.getElementById("root");
if (container === null) throw new Error('index.html has no element with id "root".');
const root = createRoot(container);

void bootScreen({
  startDemo,
  readEnv,
  createLiveAuthProvider: createClerkAuthProvider,
  createRouter: () => createBrowserRouter(appRoutes, { future: routerFutureFlags }),
}).then((screen) => {
  root.render(
    <StrictMode>
      <RootErrorBoundary>{screen}</RootErrorBoundary>
    </StrictMode>,
  );
});
