import { type ComponentType, createContext } from "react";

/** What a loader frame is given: whether the wait has passed 10 seconds (SH-02), and what Retry does. */
export interface LoaderFrameProps {
  slow: boolean;
  onRetry: () => void;
}

/**
 * The frame around the full-page loader. The /app route provides the shell's own, so the sign-in
 * check is drawn inside the shell with its counts, term and address waiting (DESIGN-SPEC f, States).
 * Without one, the loader is the plain boot screen. A context, so the shell's frame, and the
 * design-system code it is drawn with, stay in the shell's chunk instead of the first load.
 */
export const LoaderFrameContext = createContext<ComponentType<LoaderFrameProps> | null>(null);
