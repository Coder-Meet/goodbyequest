import { lazy, Suspense } from "react";
import { SilentBoundary } from "./SilentBoundary";
import { type FirstPaintSchedule, useAfterFirstPaint } from "./useAfterFirstPaint";

const Toaster = lazy(() => import("@/components/ui/sonner").then((module) => ({ default: module.Toaster })));

interface AppToasterProps {
  /** When to start loading. Tests replace it; the app waits for the first paint. */
  schedule?: FirstPaintSchedule;
}

/**
 * The app's one toast stack, at the top centre (G-18). Sonner is about 9 kB gzip, more than the
 * first load of `/` can spare (map 5.13), so it is fetched after the first paint; `notify` holds
 * any toast asked for before then. If its code cannot load, toasts go unshown and the app carries on.
 */
export function AppToaster({ schedule }: AppToasterProps) {
  const started = useAfterFirstPaint(schedule);
  if (!started) return null;
  return (
    <SilentBoundary name="Toasts">
      <Suspense fallback={null}>
        <Toaster />
      </Suspense>
    </SilentBoundary>
  );
}
