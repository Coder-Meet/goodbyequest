/**
 * The kit's test page: the course kit on the demo backend (the same mock service worker and data as
 * demo builds), outside the app's router. Served by `vite --mode demo` at
 * /src/features/course-kit/testing/harness/index.html, or built by vite.harness.config.mjs for the
 * kit's Playwright spec. `?state=watch-full` fills the watchlist's fifth slot; `?state=numeric`
 * shows CS 341 in the number-only format production served before the repair.
 */
import { setupWorker } from "msw/browser";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { ApiProvider } from "@/api/ApiProvider";
import { createQueryClient } from "@/api/queryClient";
import { AppToaster } from "@/app/AppToaster";
import { routerFutureFlags } from "@/app/router";
import { createDemoBackend } from "@/demo/backend";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import { workerHandlers } from "@/demo/start";
import { ThemeProvider } from "@/lib/theme";
import "@/styles/base.css";
import { HarnessPage } from "./HarnessPage";

const state = new URLSearchParams(window.location.search).get("state");
const backend = createDemoBackend();

if (state === "watch-full") {
  const db = backend.db();
  db.account.watchlist.push({ id: 990, sectionId: 2927, courseId: "HEALTH 105", term: "1271", notifyEnabled: false, lastNotifiedAt: null, createdAt: db.nowMicros() });
}

async function start() {
  await setupWorker(...workerHandlers(backend)).start({ quiet: true, serviceWorker: { url: "/mockServiceWorker.js" } });
  const container = document.getElementById("root");
  if (container === null) throw new Error("The harness page has no #root.");
  const router = createBrowserRouter([{ path: "*", element: <HarnessPage state={state} /> }], { future: routerFutureFlags });
  createRoot(container).render(
    <StrictMode>
      <ThemeProvider>
        <DemoAuthProvider>
          <ApiProvider queryClient={createQueryClient()}>
            <RouterProvider router={router} future={{ v7_startTransition: true }} />
            <AppToaster />
          </ApiProvider>
        </DemoAuthProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}

void start();
