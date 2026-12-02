import { useEffect } from "react";
import { Toaster as Sonner, toast } from "sonner";
import { connectToaster } from "@/lib/notify";
import { useTheme } from "@/lib/theme";
import "./toast.css";

type ToasterProps = React.ComponentProps<typeof Sonner>;

/** The 9px status mark at the start of a toast, its fill the state (DESIGN-SPEC e, Toast and Status mark). */
const mark = (fill: string) => <span aria-hidden="true" className={`block size-[9px] ${fill}`} />;

export const toastIcons = {
  success: mark("bg-success-mark"),
  info: mark("shadow-[inset_0_0_0_1.5px_currentColor]"),
  warning: mark("bg-[linear-gradient(to_top,hsl(var(--warning-mark))_55%,transparent_55%)] shadow-[inset_0_0_0_1.5px_hsl(var(--warning-mark))]"),
  error: mark("bg-destructive-mark"),
};

/**
 * The toast's parts, from the tokens. Exported for the component gallery's still specimens.
 *
 * Whatever a sentence names (a schedule name may be 60 characters with no space), the sentence keeps
 * the room the action leaves it and wraps inside it, breaking a long word where it must; the action
 * takes at most two fifths of the toast, its label ending in an ellipsis (`notify` puts it in a span
 * that truncates; the button's name stays the whole label). Before this, an "Open <name>" action
 * that could not shrink left the sentence no width at all (release rehearsal rerun, 2026-12-01).
 */
export const toastClassNames = {
  toast: "flex min-h-12 w-fit max-w-full items-center gap-3 rounded bg-ink px-4 py-2.5 font-sans text-ui text-ink-foreground shadow-float",
  content: "min-w-0 flex-1",
  title: "text-pretty [overflow-wrap:anywhere]",
  description: "text-dense opacity-80",
  icon: "flex size-[9px] shrink-0 items-center",
  actionButton: "ml-auto min-w-0 max-w-[40%] font-medium underline decoration-1 underline-offset-[3px] hit-44 ui-hover:no-underline",
  // Placed and reset in toast.css: Sonner's own rule for it outranks a single class.
  closeButton: "toast-close",
};

/**
 * The one toast stack: top centre, 16px from the top, 8px apart (checklist G-18). Each toast is ink
 * with a status mark, one sentence and at most one quiet action. Styled from the tokens, so a toast
 * is always on the app's theme (BUG-74). Show toasts with `notify`, which holds them until this has
 * mounted: `src/app/AppToaster.tsx` loads this chunk after the first paint.
 */
const Toaster = ({ toastOptions, ...props }: ToasterProps) => {
  const { resolved } = useTheme();
  // Sonner subscribes in its own effect, and a child's effects run before its parent's, so it is
  // listening by the time the toasts that waited are handed over.
  useEffect(() => connectToaster(toast), []);

  return (
    <Sonner
      theme={resolved}
      position="top-center"
      offset={16}
      gap={8}
      duration={4000}
      icons={toastIcons}
      toastOptions={{
        unstyled: true,
        ...toastOptions,
        classNames: { ...toastClassNames, ...toastOptions?.classNames },
      }}
      {...props}
    />
  );
};

export { Toaster };
