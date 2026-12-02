import type { ComponentPropsWithoutRef, ReactNode } from "react";
import type { Components, ExtraProps } from "react-markdown";
import { SeatCount } from "@/components/common/SeatCount";
import { Tag } from "@/components/common/Tag";
import { seatStatus } from "@/domain";
import { cn } from "@/lib/cn";
import { type ColumnKind, textOf } from "./rehypeAiParts";

/**
 * How each Markdown element prints inside a reply (DESIGN-SPEC e, Message): headings at title-3,
 * square bullets, quotes on a 2px rule, code in mono, and tables opened by the 2px ink rule with mono
 * caps heads, scrolling sideways inside the reply. A table of sections prints its section tags and
 * seat meters like the app's own rows. Images are not loaded: the alt text stands in for them.
 */

export type MarkdownSize = "default" | "compact";

type Node = ExtraProps["node"];

const SECTION_LABEL = /^(?:LEC|TUT|LAB|SEM|TST|PRJ|CLN|STU|ESS|FLD|ORL|RDG|WRK|WSP|DIS|EXT) \d{3}$/;
const SEATS = /^(\d{1,4})\s*\/\s*(\d{1,4})$/;

function kindOf(node: Node): ColumnKind {
  const kind = node?.properties.dataKind;
  return kind === "section" || kind === "classNumber" || kind === "seats" ? kind : "text";
}

function headingsOf(node: Node): string[] {
  const head = node?.children.find((child) => child.type === "element" && child.tagName === "thead");
  const firstRow = head?.type === "element" ? head.children.find((child) => child.type === "element" && child.tagName === "tr") : undefined;
  if (firstRow?.type !== "element") return [];
  return firstRow.children.filter((cell) => cell.type === "element" && cell.tagName === "th").map((cell) => textOf(cell).trim());
}

const cellClass = "border-b border-border py-2 pr-3 align-middle whitespace-nowrap last:pr-0";

/** The prototype's `.link`: underlined at 40% of its colour, fully on hover. */
const linkClass =
  "underline decoration-1 underline-offset-[3px] [text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)] transition-colors duration-fast ui-hover:text-link ui-hover:[text-decoration-color:currentColor]";

function Heading({ level, size, children }: { level: 3 | 4 | 5; size: MarkdownSize; children: ReactNode }) {
  const Element = `h${level}` as const;
  return <Element className={cn("pt-1 font-semibold", size === "compact" ? "text-ui" : "text-title-3")}>{children}</Element>;
}

function TableCell({ node, children, style }: ComponentPropsWithoutRef<"td"> & ExtraProps) {
  const kind = kindOf(node);
  const text = textOf(node).trim();
  if (kind === "section" && SECTION_LABEL.test(text)) {
    return (
      <td className={cellClass} style={style}>
        <Tag label={text} />
      </td>
    );
  }
  const seats = kind === "seats" ? SEATS.exec(text) : null;
  if (seats !== null) {
    const enrolled = Number(seats[1]);
    const capacity = Number(seats[2]);
    return (
      <td className={cn(cellClass, "text-right")} style={style}>
        <SeatCount enrolled={enrolled} capacity={capacity} status={seatStatus(enrolled, capacity)} />
      </td>
    );
  }
  return (
    <td className={cn(cellClass, kind === "classNumber" && "font-mono text-data text-muted-foreground tabular")} style={style}>
      {children}
    </td>
  );
}

export function markdownComponents(size: MarkdownSize): Components {
  return {
    h1: ({ children }) => <Heading level={3} size={size}>{children}</Heading>,
    h2: ({ children }) => <Heading level={3} size={size}>{children}</Heading>,
    h3: ({ children }) => <Heading level={4} size={size}>{children}</Heading>,
    h4: ({ children }) => <Heading level={5} size={size}>{children}</Heading>,
    h5: ({ children }) => <Heading level={5} size={size}>{children}</Heading>,
    h6: ({ children }) => <Heading level={5} size={size}>{children}</Heading>,
    p: ({ children }) => <p>{children}</p>,
    strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
    ul: ({ children }) => <ul className="grid list-[square] gap-1 pl-5 marker:text-subtle">{children}</ul>,
    ol: ({ children, start }) => (
      <ol start={start} className="grid list-decimal gap-1 pl-5 marker:text-subtle">
        {children}
      </ol>
    ),
    li: ({ children }) => <li className="pl-0.5 [&>p]:inline">{children}</li>,
    blockquote: ({ children }) => (
      <blockquote className="grid gap-2 border-l-2 border-border py-0.5 pl-3 text-muted-foreground">{children}</blockquote>
    ),
    hr: () => <hr className="border-0 border-t border-border" />,
    a: ({ href, children }) => {
      const external = href !== undefined && /^https?:\/\//i.test(href);
      return (
        <a href={href} className={linkClass} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
          {children}
          {external && <span className="sr-only"> (opens in a new tab)</span>}
        </a>
      );
    },
    img: ({ alt }) => (alt === undefined || alt === "" ? null : <span className="text-muted-foreground">{alt}</span>),
    pre: ({ children }) => (
      <pre
        tabIndex={0}
        className="m-0 overflow-x-auto whitespace-pre border-l-2 border-ink bg-muted px-3.5 py-3 font-mono text-[0.8125rem] leading-5 tabular [tab-size:4]"
      >
        {children}
      </pre>
    ),
    code: ({ node, className, children }) =>
      node?.properties.dataBlock === true ? (
        <code className={className}>{children}</code>
      ) : (
        <code className="font-mono text-[0.93em] font-code tabular [overflow-wrap:anywhere]">{children}</code>
      ),
    table: ({ node, children }) => {
      const headings = headingsOf(node);
      return (
        <div
          role="region"
          aria-label={headings.length > 0 ? `Table: ${headings.join(", ")}` : "Table"}
          tabIndex={0}
          // Positioned, so the cells' absolutely placed parts (a seat count's words for screen readers)
          // scroll and clip with the table instead of widening the page.
          className="relative overflow-x-auto border-t-2 border-ink"
        >
          <table className="w-full border-collapse text-ui">{children}</table>
        </div>
      );
    },
    th: ({ node, children, style }) => (
      <th
        style={style}
        className={cn("type-label border-b border-border py-2 pr-3 text-left whitespace-nowrap last:pr-0", kindOf(node) === "seats" && "text-right")}
      >
        {children}
      </th>
    ),
    td: TableCell,
  };
}

