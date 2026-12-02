import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Stepper } from "@/components/states/Stepper";
import { cn } from "@/lib/cn";

/**
 * Buttons (DESIGN-SPEC e, Button). The stock shadcn variant names are kept, so code written against
 * them still compiles; each maps to the spec:
 *
 * - `default`: Primary. The one cobalt fill in view.
 * - `secondary` (and its stock alias `outline`): Secondary. Card ground, control border.
 * - `destructive`: a confirmed removal ("Remove CS 479 LEC 003"). Card ground, red border and text.
 * - `link`: Quiet. An underlined word with no box, given a 44px hit area on phones.
 * - `ghost`: an icon or nav button with no border (muted text, hover ground).
 *
 * Heights are 40 (`sm` 32, `lg` 52) and 44 on phones. A disabled button keeps its reason printed
 * beside it (see `DisabledReason`). `pending` shows the stepper; pass the pending label as children
 * ("Applying P1…").
 */
const buttonVariants = cva(
  [
    "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded border border-transparent",
    "font-sans text-ui font-medium leading-none",
    "transition-[background-color,border-color,color,transform] duration-fast ease-settle",
    "ui-active:scale-[0.97]",
    "disabled:cursor-not-allowed disabled:border-transparent disabled:bg-muted disabled:text-subtle disabled:ui-active:scale-100",
    "aria-busy:cursor-progress",
    "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
    "[&_svg[data-icon=arrow-right]]:transition-transform [&_svg[data-icon=arrow-right]]:duration-base ui-hover:[&_svg[data-icon=arrow-right]]:translate-x-[3px]",
  ],
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground ui-hover:bg-primary-hover ui-active:bg-primary-press",
        secondary: "border-input bg-card text-foreground ui-hover:border-input-hover ui-hover:bg-muted ui-active:bg-border",
        outline: "border-input bg-card text-foreground ui-hover:border-input-hover ui-hover:bg-muted ui-active:bg-border",
        destructive: "border-destructive-mark bg-card text-destructive ui-hover:bg-destructive-tint",
        ghost: "text-muted-foreground ui-hover:bg-muted ui-hover:text-foreground ui-active:bg-border",
        link: [
          "hit-44 rounded-none border-0 bg-transparent text-inherit underline decoration-1 underline-offset-[3px]",
          "[text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)]",
          // Pressed keeps the link colour: the darker press cobalt is under 4.5:1 on the dark page.
          "ui-hover:text-link ui-hover:[text-decoration-color:currentColor] ui-active:scale-100 ui-active:text-link ui-active:[text-decoration-color:currentColor]",
          "disabled:bg-transparent disabled:no-underline",
        ],
      },
      size: {
        default: "h-control px-4",
        sm: "h-control-dense gap-1.5 px-3 text-dense",
        lg: "h-control-large px-[22px] text-body",
        icon: "size-10 p-0 max-tablet:size-11 [&_svg]:size-5",
        "icon-sm": "size-8 p-0 max-tablet:size-11 [&_svg]:size-4",
      },
    },
    compoundVariants: [{ variant: "link", className: "h-auto min-h-6 gap-1.5 p-0" }],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Working: disabled, marked busy, with the stepper before the label. Ignored with `asChild`. */
  pending?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, pending = false, disabled, children, ...props }, ref) => {
    if (asChild) {
      return (
        <Slot className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>
          {children}
        </Slot>
      );
    }
    return (
      <button
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled === true || pending}
        aria-busy={pending || undefined}
        {...props}
      >
        {pending && <Stepper />}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";

/**
 * For a quiet button whose label holds a schedule name, which may be one unbroken 60-character word:
 * the label wraps, inside the word when it must, instead of pushing its container wider (G-23). On
 * one line it looks as before.
 */
export const wrappingLinkClassName = "whitespace-normal text-left leading-5 [overflow-wrap:anywhere]";

export { Button, buttonVariants };
