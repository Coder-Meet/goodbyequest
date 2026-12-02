import { Component, type ReactNode } from "react";

interface SilentBoundaryProps {
  /** Names the part in the console warning. */
  name: string;
  /** What shows in its place once it has failed. Nothing, by default. */
  fallback?: ReactNode;
  children: ReactNode;
}

/** For optional extras such as analytics: if one fails, it disappears instead of taking the app down. */
export class SilentBoundary extends Component<SilentBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error): void {
    console.warn(`${this.props.name} failed and was switched off`, error);
  }

  override render(): ReactNode {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}
