import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { RemoveIcon } from "@/components/common/icons";
import { cn } from "@/lib/cn";
import { scrim, useReturnFocus } from "./floating";

/**
 * A sheet (DESIGN-SPEC e, Sheet): on phones it comes up from the bottom, opened by a 2px ink rule,
 * at most 86svh, travelling in over 320ms. `side` also gives the side drawers the shell uses.
 */
const Sheet = SheetPrimitive.Root;

const SheetTrigger = SheetPrimitive.Trigger;

const SheetClose = SheetPrimitive.Close;

const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => <SheetPrimitive.Overlay className={cn(scrim, className)} {...props} ref={ref} />);
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

const sheetVariants = cva(
  [
    // A long name or address breaks inside itself rather than widen the sheet (ruling B, as Dialog).
    "fixed z-50 flex flex-col bg-popover text-popover-foreground shadow-float [overflow-wrap:anywhere]",
    "motion-reduce:data-[state=open]:animate-fade-in-reduced motion-reduce:data-[state=closed]:animate-fade-out-reduced",
  ],
  {
    variants: {
      side: {
        bottom:
          "inset-x-0 bottom-0 max-h-[86svh] border-t-2 border-t-ink data-[state=open]:animate-sheet-in-bottom data-[state=closed]:animate-sheet-out-bottom",
        top: "inset-x-0 top-0 max-h-[86svh] border-b border-t-2 border-t-ink data-[state=open]:animate-sheet-in-top data-[state=closed]:animate-sheet-out-top",
        left: "inset-y-0 left-0 h-full w-[min(320px,85vw)] border-r border-t-2 border-t-ink data-[state=open]:animate-sheet-in-left data-[state=closed]:animate-sheet-out-left",
        right:
          "inset-y-0 right-0 h-full w-[min(320px,85vw)] border-l border-t-2 border-t-ink data-[state=open]:animate-sheet-in-right data-[state=closed]:animate-sheet-out-right",
      },
    },
    defaultVariants: {
      side: "bottom",
    },
  },
);

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {
  /** The close button in the head's corner. On by default. */
  showClose?: boolean;
}

const SheetContent = React.forwardRef<React.ElementRef<typeof SheetPrimitive.Content>, SheetContentProps>(
  ({ side = "bottom", className, children, showClose = true, onOpenAutoFocus, onCloseAutoFocus, ...props }, ref) => (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        ref={ref}
        className={cn(sheetVariants({ side }), className)}
        {...useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus })}
        {...props}
      >
        {children}
        {showClose && (
          <SheetPrimitive.Close className="absolute right-1 top-1 grid size-11 place-items-center rounded text-muted-foreground transition-colors duration-fast ui-hover:bg-muted ui-hover:text-foreground">
            <RemoveIcon label="Close" />
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  ),
);
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex min-h-[52px] flex-col justify-center gap-0.5 border-b border-border py-2 pl-4 pr-14", className)} {...props} />
);
SheetHeader.displayName = "SheetHeader";

/** Repeats the count in the primary ("Show 10,950 courses") and puts disabled actions beside their reason. */
const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "mt-auto flex items-center gap-3 border-t border-border px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3",
      className,
    )}
    {...props}
  />
);
SheetFooter.displayName = "SheetFooter";

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title ref={ref} className={cn("text-title-3 font-semibold text-foreground", className)} {...props} />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description ref={ref} className={cn("text-dense text-muted-foreground", className)} {...props} />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
};
