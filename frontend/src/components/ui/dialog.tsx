import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { RemoveIcon } from "@/components/common/icons";
import { cn } from "@/lib/cn";
import { dialogMotion, scrim, useReturnFocus } from "./floating";

/**
 * A dialog (DESIGN-SPEC e, Dialog): 440px, square, the popover ground opened by a 2px ink rule, the
 * float shadow over a scrim. Head 16 16 12 with a title-3 and a 40px close; actions right-aligned.
 * On phones it becomes a bottom sheet whose buttons keep their own width (decision 10). Escape and
 * the scrim close it; focus is trapped inside while it is open.
 */
const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => <DialogPrimitive.Overlay ref={ref} className={cn(scrim, className)} {...props} />);
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

/** Centres a dialog without a transform, so its own entrance can animate one. Phones: at the bottom. */
export const dialogFrame = "pointer-events-none fixed inset-0 z-50 grid place-items-center p-4 max-tablet:items-end max-tablet:p-0";

/**
 * Nothing in a dialog may be wider than the panel, whatever a field holds (ruling B: a 60-character
 * schedule name with no spaces). Two rules hold that at every level:
 * - every grid has one column no wider than its box (`grid-cols-1` is `minmax(0, 1fr)`; an `auto`
 *   column grows to the longest word and lays everything in it out wider than the panel);
 * - a word breaks inside itself when, and only when, it cannot fit on a line of its own
 *   (`overflow-wrap: anywhere`, inherited by every part).
 */
export const dialogPanel = cn(
  "pointer-events-auto relative grid w-full grid-cols-1 max-w-[440px] border-t-2 border-t-ink bg-popover text-popover-foreground shadow-float [overflow-wrap:anywhere]",
  "max-h-[calc(100dvh-2rem)] overflow-y-auto max-tablet:max-h-[86svh] max-tablet:max-w-none",
  dialogMotion,
);

/** The 40px close in the head's corner (44 on phones). Exported for the gallery's still specimen. */
export const dialogCloseClassName =
  "absolute right-2 top-2 grid size-10 place-items-center rounded text-muted-foreground transition-colors duration-fast ui-hover:bg-muted ui-hover:text-foreground max-tablet:size-11";

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** The 40px close button in the head. On by default. */
    showClose?: boolean;
  }
>(({ className, children, showClose = true, onOpenAutoFocus, onCloseAutoFocus, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <div className={dialogFrame}>
      <DialogPrimitive.Content ref={ref} className={cn(dialogPanel, className)} {...useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus })} {...props}>
        {children}
        {showClose && (
          <DialogPrimitive.Close className={dialogCloseClassName}>
            <RemoveIcon label="Close" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </div>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("grid grid-cols-1 gap-1 px-4 pb-3 pr-14 pt-4", className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

/** The dialog's content between head and actions, 16px in. */
const DialogBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("grid grid-cols-1 gap-3.5 px-4 pb-4 text-ui", className)} {...props} />
);
DialogBody.displayName = "DialogBody";

/**
 * The actions, right-aligned at their own width (decision 10). They wrap onto more lines when they
 * do not fit side by side, and none can be wider than the footer: a wider one, right-aligned, would
 * start past the panel's left edge, where no scrolling reaches it.
 */
export const dialogFooterClassName =
  "flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 max-tablet:pb-[calc(0.75rem+env(safe-area-inset-bottom))] [&>*]:max-w-full";

/**
 * An action whose label repeats a name ("Delete Plan A", "Add to Plan A"): it keeps its own width
 * while the label fits on one line, and once it does not, the label wraps inside the button, which
 * grows taller (40px stays the least, 44px on phones). Never an ellipsis: it would hide which
 * schedule the action is about.
 */
export const dialogActionClassName = "h-auto min-h-control whitespace-normal py-2 text-center leading-5";

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn(dialogFooterClassName, className)} {...props} />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-title-3 font-semibold text-foreground", className)} {...props} />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-ui text-muted-foreground", className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
