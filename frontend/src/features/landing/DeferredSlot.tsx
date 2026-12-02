import { Component, type ReactNode, Suspense } from "react";

interface LoadBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

/** Catches a part that failed to load or to draw, so only that part is replaced by `fallback`. */
class LoadBoundary extends Component<LoadBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error): void {
    console.error("Part of the landing page failed to load", error);
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * Where a part of the deferred chunk goes: nothing while it loads, `failed` if it cannot load, and
 * the hero around it stays on screen either way.
 */
export function DeferredSlot({ failed = null, children }: { failed?: ReactNode; children: ReactNode }) {
  return (
    <LoadBoundary fallback={failed}>
      <Suspense fallback={null}>{children}</Suspense>
    </LoadBoundary>
  );
}
