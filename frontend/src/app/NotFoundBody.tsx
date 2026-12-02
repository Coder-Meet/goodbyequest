import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRightIcon } from "@/components/common/icons";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { brand } from "@/content/brand";

interface Way {
  to: string;
  label: string;
}

interface NotFoundBodyProps {
  /** The address that named nothing, as the visitor typed or followed it. */
  address: string;
  /** The way back, drawn as the primary with its arrow ("Go to AI Chat →"). */
  way: Way;
  /** A quiet second way ("Browse courses"). */
  alternative: Way;
  /** The selected term's label, for the row's sections column. Outside the app no term is resolved. */
  termLabel?: string;
  /** After the row. */
  children?: ReactNode;
}

/**
 * The 404's body (SH-12, SH-13; DESIGN-SPEC f and m.8, `states-not-found-app`, `states-not-found`),
 * the same inside and outside the shell: "404", "This page isn't offered this term.", the address
 * that named nothing, the ways out as client-side links, and the address printed as a course row,
 * ERR 404. The page's own heading comes before it, so its display line is an h2.
 */
export function NotFoundBody({ address, way, alternative, termLabel, children }: NotFoundBodyProps) {
  return (
    <div className="grid gap-[22px] px-margin pb-16 pt-10 max-tablet:pt-6">
      <span aria-hidden="true" className="font-display text-[2.5rem] leading-[0.9] text-subtle">
        404
      </span>
      <h2 className="type-display max-w-[15ch] text-display-l">This page isn’t offered this term.</h2>
      <p className="max-w-[56ch] text-body text-muted-foreground">
        Nothing in {brand.name} lives at{" "}
        <code className="whitespace-nowrap bg-muted px-1 py-0.5 font-mono text-data font-medium text-foreground">{address}</code>. The
        link may be old, or mistyped.
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button asChild className="gap-3.5">
          <Link to={way.to}>
            {way.label}
            <ArrowRightIcon />
          </Link>
        </Button>
        <Button asChild variant="link">
          <Link to={alternative.to}>{alternative.label}</Link>
        </Button>
      </div>
      <ErrorRow address={address} termLabel={termLabel ?? "this term"} />
      {children}
    </div>
  );
}

/** The course list's columns: code, course, Liked, Easy, Useful, Reviews, sections. Reviews goes below 1024px. */
const columns =
  "grid grid-cols-[96px_minmax(0,1fr)_52px_52px_60px_72px_250px] items-center gap-x-3 px-margin max-lg:grid-cols-[84px_minmax(0,1fr)_44px_44px_48px_200px]";
const rating = "text-right font-mono text-data text-subtle max-tablet:hidden";

/**
 * The address printed as a course row (prototype `.crow`): code ERR 404, "Page not found", no
 * ratings, and the sections cell saying there is no page here. On phones it takes the course row's
 * two lines, with the ratings beside the code. A picture of a row, so it is hidden from assistive
 * tech; the headings and the sentence above say the same.
 */
function ErrorRow({ address, termLabel }: { address: string; termLabel: string }) {
  return (
    <div aria-hidden="true" className="-mx-margin mt-6 border-t-2 border-t-ink">
      <div className={`${columns} min-h-8 border-b border-border bg-background font-mono text-label font-medium uppercase text-subtle max-tablet:hidden`}>
        <span>Code</span>
        <span>Course</span>
        <span className="text-right">Liked</span>
        <span className="text-right">Easy</span>
        <span className="text-right">Useful</span>
        <span className="text-right max-lg:hidden">Reviews</span>
        <span>Sections · {termLabel}</span>
      </div>
      <div className={`${columns} min-h-[60px] border-b border-border bg-card py-2 max-tablet:grid-cols-[minmax(0,1fr)_auto] max-tablet:gap-y-0.5 max-tablet:py-2.5`}>
        <span className="self-start pt-0.5 font-mono text-data font-medium max-tablet:text-ui">ERR 404</span>
        <span className="grid min-w-0 max-tablet:col-span-2 max-tablet:row-start-2">
          <b className="truncate text-[0.9375rem] font-medium">Page not found</b>
          <span className="truncate text-dense text-muted-foreground max-tablet:hidden">No course, schedule or chat lives at {address}</span>
        </span>
        <span className="hidden gap-2.5 justify-self-end font-mono text-small text-muted-foreground max-tablet:col-start-2 max-tablet:row-start-1 max-tablet:flex">
          {["L", "E", "U"].map((key) => (
            <span key={key}>
              {key} <b className="font-medium text-foreground">–</b>
            </span>
          ))}
        </span>
        <span className={rating}>–</span>
        <span className={rating}>–</span>
        <span className={rating}>–</span>
        <span className={`${rating} max-lg:hidden`}>–</span>
        <span className="flex items-center gap-2 whitespace-nowrap text-dense max-tablet:col-span-2 max-tablet:pt-1">
          <StatusBadge tone="unknown">No page</StatusBadge>
          <span className="text-muted-foreground">at this address</span>
        </span>
      </div>
    </div>
  );
}
