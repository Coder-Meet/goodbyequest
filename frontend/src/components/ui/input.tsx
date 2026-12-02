import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * A text input (DESIGN-SPEC e, Input): 40px (44 on phones), 1px control border, 2px radius, 14px
 * text (16px on phones, so iOS does not zoom). Set `aria-invalid` for the error look; the sentence
 * that explains the error belongs under it (see `Field`).
 */
export const inputClassName = [
  "flex h-control w-full min-w-0 rounded border border-input bg-card px-3 text-ui text-foreground",
  "transition-colors duration-fast placeholder:text-subtle max-tablet:text-body",
  "aria-[invalid=true]:border-destructive-mark",
  "disabled:cursor-not-allowed disabled:border-transparent disabled:bg-muted disabled:text-subtle",
  "file:border-0 file:bg-transparent file:text-ui file:font-medium file:text-foreground",
].join(" ");

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(({ className, type, ...props }, ref) => {
  return <input type={type} className={cn(inputClassName, className)} ref={ref} {...props} />;
});
Input.displayName = "Input";

export { Input };
