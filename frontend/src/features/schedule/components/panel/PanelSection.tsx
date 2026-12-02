import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";

/**
 * One ruled section of the side panel (spec f, Schedule panel): a 15/20 semibold head with its count
 * in mono, a short note on the right, then its content. The first section opens with the ink rule.
 */
export function PanelSection({
  title,
  count,
  aside,
  lead = false,
  icon,
  children,
  className,
}: {
  title: string;
  count?: number;
  aside?: ReactNode;
  lead?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section className={cn("sc-psec", className)} data-lead={lead || undefined} aria-labelledby={id}>
      <header>
        <h2 id={id}>
          {icon}
          {title}
          {count !== undefined && (
            <>
              {" "}
              <span className="font-mono font-medium">{count}</span>
            </>
          )}
        </h2>
        {aside !== undefined && <span className="text-small text-muted-foreground">{aside}</span>}
      </header>
      {children}
    </section>
  );
}
