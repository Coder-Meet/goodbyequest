import { lazy, Suspense } from "react";
import { IS_DEMO } from "@/config/env";
import { SilentBoundary } from "./SilentBoundary";
import { type FirstPaintSchedule, useAfterFirstPaint } from "./useAfterFirstPaint";

const Analytics = lazy(() => import("@vercel/analytics/react").then((module) => ({ default: module.Analytics })));
const SpeedInsights = lazy(() =>
  import("@vercel/speed-insights/react").then((module) => ({ default: module.SpeedInsights })),
);

interface TelemetryProps {
  /** When to start loading. Tests replace it; the app waits for the first paint. */
  schedule?: FirstPaintSchedule;
}

/**
 * Vercel Analytics and Speed Insights (G-05). Mounted above the router, so it covers every route.
 * Their code is fetched only after the first paint, so it never competes with the page, and a
 * failure to load it is contained.
 */
export function Telemetry({ schedule }: TelemetryProps) {
  const started = useAfterFirstPaint(schedule);

  // Demo builds show fake data to reviewers and test runs; their traffic is not product usage.
  if (IS_DEMO || !started) return null;
  return (
    <SilentBoundary name="Analytics">
      <Suspense fallback={null}>
        <Analytics />
        <SpeedInsights />
      </Suspense>
    </SilentBoundary>
  );
}
