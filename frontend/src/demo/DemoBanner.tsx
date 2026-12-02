import { createRoot } from "react-dom/client";
import { DEFAULT_SCENARIO, type Scenario } from "./scenarios";

/**
 * The permanent "Demo data" label (FRONTEND-MAP 5.12, guard 5). It never takes a click, so it
 * cannot cover a control, and it names the scenario when it is not the default one. It sits in the
 * bottom-right corner, clear of the rail's Sign out, and on phones above the shell's tab bar.
 */
export function DemoBanner({ scenario }: { scenario: Scenario }) {
  return (
    <aside
      aria-label="Demo mode"
      className="pointer-events-none fixed bottom-2 right-2 z-50 rounded-md border bg-background px-2 py-1 text-xs text-foreground shadow max-tablet:bottom-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom)+8px)]"
    >
      Demo data{scenario === DEFAULT_SCENARIO ? "" : ` · ${scenario}`}
    </aside>
  );
}

export const DEMO_BANNER_ID = "gq-demo-banner";

/**
 * Renders the banner in its own root beside the app's, so it stays on screen whatever the app
 * shows, the last-resort error screen included. Returns a function that removes the banner this
 * call mounted (nothing, when one was already there); the demo never calls it, tests do.
 */
export function mountDemoBanner(scenario: Scenario): () => void {
  if (document.getElementById(DEMO_BANNER_ID) !== null) return () => undefined;
  const host = document.createElement("div");
  host.id = DEMO_BANNER_ID;
  document.body.append(host);
  const root = createRoot(host);
  root.render(<DemoBanner scenario={scenario} />);
  return () => {
    root.unmount();
    host.remove();
  };
}
