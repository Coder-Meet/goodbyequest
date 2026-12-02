import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { BrandLockup, BrandMark } from "./BrandLockup";

/**
 * The navigation rail and phone navigation (DESIGN-SPEC e). Presentational: the shell supplies the
 * links (React Router's NavLink sets `aria-current="page"`, which these styles key on) and the data.
 * 240px wide; icons only (56px) from 768 to 1199px, where labels become tooltips; on phones a 52px
 * header and a 60px tab bar take its place.
 */

/** Hidden while the rail is collapsed to icons (768 to 1199px). */
const collapsedHidden = "tablet:max-xl:hidden";
/** Out of sight while the rail is collapsed, but still read out: the name of an icon-only link. */
const collapsedUnseen = "tablet:max-xl:sr-only";

export function Rail({ className, children, label = "Main" }: { className?: string; children: ReactNode; label?: string }) {
  return (
    <aside
      aria-label={label}
      className={cn(
        "sticky top-0 z-20 flex h-dvh w-rail shrink-0 flex-col border-r border-border bg-background max-tablet:hidden tablet:max-xl:w-rail-collapsed",
        className,
      )}
    >
      {children}
    </aside>
  );
}

/**
 * The brand row: 56px, the mark and the unstruck wordmark; the mark alone when collapsed. Put the
 * class on the shell's own link (a router Link, so going home is not a page load) around the content.
 */
export const railBrandClassName =
  "flex h-page-head shrink-0 items-center border-b border-border px-4 tablet:max-xl:justify-center tablet:max-xl:px-0";

export function RailBrandContent() {
  return (
    <>
      <BrandLockup className={collapsedHidden} />
      <BrandMark size={24} label="GoodbyeQuest" className="hidden tablet:max-xl:inline-block" />
    </>
  );
}

/** The term block: "TERM", "Winter 2027", and a note ("The only term posted"), or a switcher in its place. */
export function RailTerm({ term, note, children, className }: { term?: string; note?: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-0.5 border-b border-border px-4 pb-3.5 pt-3", collapsedHidden, className)}>
      {children ?? (
        <>
          <span className="type-label">Term</span>
          <span className="text-[0.9375rem] font-medium">{term}</span>
          {note !== undefined && <span className="text-small text-muted-foreground">{note}</span>}
        </>
      )}
    </div>
  );
}

export function RailNav({ className, children }: { className?: string; children: ReactNode }) {
  return <ul className={cn("grid grid-cols-[minmax(0,1fr)] py-2.5", className)}>{children}</ul>;
}

/** Put on the link of a destination. The current one (aria-current) is ink with a 4 × 20 cobalt bar. */
export const railItemClassName = cn(
  "group relative flex h-10 w-full items-center gap-2.5 px-4 font-medium text-muted-foreground transition-colors duration-fast",
  "ui-hover:bg-muted ui-hover:text-foreground focus-visible:outline-offset-[-2px]",
  "aria-[current=page]:text-foreground aria-[current=page]:before:absolute aria-[current=page]:before:left-0 aria-[current=page]:before:top-2.5 aria-[current=page]:before:h-5 aria-[current=page]:before:w-1 aria-[current=page]:before:bg-primary",
  "tablet:max-xl:justify-center tablet:max-xl:px-0",
);

/**
 * Inside a rail link: the 20px icon, the label, a dotted leader and a mono count (AI Chat 3, Watchlist
 * 4/5). While the rail is collapsed only the icon shows; the label and count still name the link.
 */
export function RailItemContent({ icon, label, count }: { icon: ReactNode; label: string; count?: string }) {
  return (
    <>
      {icon}
      <span className={cn("whitespace-nowrap", collapsedUnseen)}>{label}</span>
      {count !== undefined && (
        <>
          <span aria-hidden="true" className={cn("mx-0.5 mb-3.5 h-0 min-w-3 flex-1 self-end border-b-[1.5px] border-dotted border-input", collapsedHidden)} />
          <span className={cn("font-mono text-small font-medium text-subtle tabular group-aria-[current=page]:text-foreground", collapsedUnseen)}>
            <span className="sr-only">, </span>
            {count}
          </span>
        </>
      )}
    </>
  );
}

/** Chat history under AI Chat: "+ New chat", recent threads, "All chats · 3 of 30". Hidden when collapsed. */
export function RailSubList({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className={cn("grid grid-cols-[minmax(0,1fr)] pb-2 pl-[46px] pt-0.5", collapsedHidden, className)}>
      {children}
    </ul>
  );
}

/** Put on each link in the sub-list. The open thread (aria-current) is ink with a 2px ink edge. */
export const railSubItemClassName = cn(
  "flex min-h-8 min-w-0 items-center pr-4 text-left text-dense text-muted-foreground transition-colors duration-fast ui-hover:text-link",
  "[&>span]:truncate aria-[current=page]:-ml-3 aria-[current=page]:pl-2.5 aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-[inset_2px_0_0_hsl(var(--ink))]",
);

/** The foot of the rail: theme, signed-in address, sign out. */
export function RailFoot({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mt-auto border-t border-border", className)}>{children}</div>;
}

/** One block in the foot, with its mono caps key ("THEME", "SIGNED IN"). Hidden when collapsed. */
export function RailFootSection({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <section aria-label={label} className={cn("grid gap-1.5 border-b border-border px-4 py-3", collapsedHidden, className)}>
      <span aria-hidden="true" className="type-label">
        {label}
      </span>
      {children}
    </section>
  );
}

/** The phone tab bar: five destinations, 60px plus the safe area, fixed to the bottom. */
export function TabBar({ label = "Main", className, children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <nav
      aria-label={label}
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 grid h-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom))] grid-cols-5 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] tablet:hidden",
        className,
      )}
    >
      {children}
    </nav>
  );
}

/** Put on each tab bar link: icon over a 12px word; current is ink with a 20 × 4 cobalt bar on top. */
export const tabBarItemClassName = cn(
  "relative grid min-h-11 content-center justify-items-center gap-1 text-small text-muted-foreground focus-visible:outline-offset-[-2px]",
  "aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:before:absolute aria-[current=page]:before:-top-px aria-[current=page]:before:left-1/2 aria-[current=page]:before:h-1 aria-[current=page]:before:w-5 aria-[current=page]:before:-translate-x-1/2 aria-[current=page]:before:bg-primary",
);

/**
 * The phone header: 52px, sticky, the mark, the page's name in Bricolage 18, the term and an account
 * button. The 44px account button sits 4px from the edge; without one, the term keeps the 16px margin.
 */
export function PhoneHeader({ title, term, account, className }: { title: string; term?: string; account?: ReactNode; className?: string }) {
  return (
    <header
      className={cn(
        "sticky top-0 z-[25] flex h-[52px] items-center gap-2.5 border-b border-border bg-background pl-4 tablet:hidden",
        account === undefined ? "pr-4" : "pr-1",
        className,
      )}
    >
      <BrandMark size={24} />
      <p className="font-display text-[1.125rem] font-title leading-none">{title}</p>
      {term !== undefined && <span className="ml-auto text-small text-muted-foreground">{term}</span>}
      {account}
    </header>
  );
}
