import { QueryClient } from "@tanstack/react-query";
import { setupWorker } from "msw/browser";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ApiProvider } from "@/api/ApiProvider";
import { Toaster } from "@/components/ui/sonner";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import { DEMO_USER } from "@/demo/demoSession";
import { ThemeProvider } from "@/lib/theme";
import { setStoreUser } from "@/stores/createUserStore";
import "@/styles/base.css";
import { messageOverlayStore } from "../../overlay/messageOverlayStore";
import { specimenHandlers } from "./handlers";
import { seedAppliedCards } from "./seed";
import { Specimen } from "./Specimen";

/** The app runs with React Router's v7 behaviour switched on (`src/app/router.tsx`); so does this router. */
const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

declare global {
  interface Window {
    /** Set once the mock routes run and the page has rendered; the browser test waits for it. */
    __specimenReady?: true;
  }
}

async function start(): Promise<void> {
  await setupWorker(...specimenHandlers()).start({ serviceWorker: { url: "/mockServiceWorker.js" }, onUnhandledRequest: "bypass", quiet: true });
  // The demo student's overlay, emptied and seeded on every load so each visit shows the same states.
  setStoreUser(DEMO_USER.id);
  messageOverlayStore.setState({ entries: {} });
  seedAppliedCards(Date.now());

  const container = document.getElementById("root");
  if (container === null) throw new Error("The specimen page has no #root.");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  createRoot(container).render(
    // The kit links to app pages; here they lead nowhere, so the router stays in memory.
    <MemoryRouter initialEntries={["/app/chat"]} future={ROUTER_FUTURE}>
      <ThemeProvider>
        <DemoAuthProvider>
          <ApiProvider queryClient={queryClient}>
            <Specimen state={new URLSearchParams(window.location.search).get("state")} />
            <Toaster />
          </ApiProvider>
        </DemoAuthProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
  window.__specimenReady = true;
}

void start();
