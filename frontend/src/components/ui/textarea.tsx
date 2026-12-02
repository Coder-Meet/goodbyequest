import * as React from "react";
import { cn } from "@/lib/cn";
import { inputClassName } from "./input";

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

/** A multi-line input with the input's box. It never shows a resize grip (DESIGN-SPEC e, Composer). */
const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(inputClassName, "h-auto min-h-20 resize-none py-2.5 leading-normal", className)}
      ref={ref}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export { Textarea };
