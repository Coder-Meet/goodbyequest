import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** One chapter of the gallery: a 200px margin with the name and a note, then the specimens. */
export function GallerySection({ id, title, note, children }: { id: string; title: string; note: string; children: ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid scroll-mt-28 grid-cols-[200px_minmax(0,1fr)] gap-x-8 border-b border-border px-margin pb-12 pt-8 max-md:grid-cols-1 max-md:gap-y-4"
    >
      <div className="grid content-start gap-2 md:sticky md:top-[116px] md:self-start">
        <h2 id={`${id}-title`} className="text-title-2">
          {title}
        </h2>
        <p className="text-small text-muted-foreground">{note}</p>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-7">{children}</div>
    </section>
  );
}

/** A captioned group of specimens. */
export function Specimen({ title, caption, className, children }: { title?: string; caption?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("grid min-w-0 content-start gap-3", className)}>
      {title !== undefined && <h3 className="text-title-3 font-semibold">{title}</h3>}
      {children}
      {caption !== undefined && <p className="max-w-[80ch] text-small text-muted-foreground">{caption}</p>}
    </div>
  );
}

/** The same specimen in both themes, side by side, or one above the other when `stacked` (and on narrow screens). */
export function ThemePair({ children, stacked = false, className }: { children: ReactNode; stacked?: boolean; className?: string }) {
  return (
    <div className={cn("grid gap-px border border-border bg-border", stacked ? "grid-cols-1" : "grid-cols-2 max-wide:grid-cols-1", className)}>
      {(["light", "dark"] as const).map((theme) => (
        <div key={theme} className={cn(theme, "grid min-w-0 content-start gap-3 bg-background p-4 text-foreground")} data-theme-specimen={theme}>
          <span className="type-label">{theme === "light" ? "Light" : "Dark"}</span>
          {children}
        </div>
      ))}
    </div>
  );
}

/** A row of a specimen table: a key at the left, the specimens after it. */
export function SpecimenRow({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-[110px_minmax(0,1fr)] items-center gap-3.5 border-b border-rule-faint py-3 max-tablet:grid-cols-1", className)}>
      <span className="text-small text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-3.5">{children}</div>
    </div>
  );
}
