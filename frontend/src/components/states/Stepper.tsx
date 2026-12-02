import { cn } from "@/lib/cn";

/**
 * Loading, drawn as the sheet's own glyph: three slots that fill one, two, three in turn
 * (DESIGN-SPEC e, Skeleton; g). There is no spinner anywhere. Always next to words that say what is
 * loading, so it is hidden from assistive tech.
 */
export function Stepper({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("stepper", className)}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** The stepper and a sentence naming what is loading: "Loading sections…". Announced politely. */
export function LoadingLine({ children, className }: { children: string; className?: string }) {
  return (
    <p role="status" className={cn("flex items-center gap-2 text-ui text-muted-foreground", className)}>
      <Stepper />
      <span>{children}</span>
    </p>
  );
}
