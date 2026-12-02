import { splitAiCodes } from "../text/aiCodes";

/**
 * One rehype step over the HTML tree react-markdown builds from the AI's text, before it is
 * rendered:
 *
 * - codes in prose are wrapped in `<span class="cx">` so they print in mono (spec d.1);
 * - `<code>` inside `<pre>` is marked as a block, so the renderer can tell it from inline code;
 * - each body cell of a table learns what its column holds (a section, a class number, seats), so a
 *   table of sections prints like the app's section rows (spec e, Message).
 *
 * The tree is walked by hand with the few node shapes it needs, rather than through unist helpers
 * the app does not depend on directly.
 */

interface TextNode {
  type: "text";
  value: string;
}

interface ElementNode {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: unknown[];
}

export type ColumnKind = "section" | "classNumber" | "seats" | "text";

function isElement(node: unknown, tagName?: string): node is ElementNode {
  if (typeof node !== "object" || node === null) return false;
  if (!("type" in node) || node.type !== "element" || !("tagName" in node) || !("children" in node)) return false;
  return tagName === undefined || node.tagName === tagName;
}

function isText(node: unknown): node is TextNode {
  return typeof node === "object" && node !== null && "type" in node && node.type === "text" && "value" in node;
}

function childrenOf(node: unknown): unknown[] {
  return typeof node === "object" && node !== null && "children" in node && Array.isArray(node.children) ? node.children : [];
}

/** The plain text inside a node, as a reader sees it. */
export function textOf(node: unknown): string {
  if (isText(node)) return node.value;
  return childrenOf(node).map(textOf).join("");
}

function codeSpan(value: string): ElementNode {
  return { type: "element", tagName: "span", properties: { className: ["cx"] }, children: [{ type: "text", value }] };
}

/** Elements whose text is left exactly as written. */
const VERBATIM = new Set(["code", "pre"]);

function markCodes(parent: unknown): void {
  const children = childrenOf(parent);
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (isText(child)) {
      const parts = splitAiCodes(child.value);
      if (!parts.some((part) => part.isCode)) continue;
      const replacement = parts.map((part) => (part.isCode ? codeSpan(part.text) : { type: "text", value: part.text }));
      children.splice(index, 1, ...replacement);
      // Step over what was inserted: the new spans hold codes already.
      index += replacement.length - 1;
    } else if (isElement(child) && !VERBATIM.has(child.tagName)) {
      markCodes(child);
    }
  }
}

export function columnKindOf(heading: string): ColumnKind {
  const words = heading.trim().toLowerCase();
  if (/^(section|sec\.?|section code)$/.test(words)) return "section";
  if (/^class( number| no\.?| #)?$/.test(words)) return "classNumber";
  if (/seat|enrol/.test(words)) return "seats";
  return "text";
}

function rowsIn(section: unknown): ElementNode[] {
  return childrenOf(section).filter((node): node is ElementNode => isElement(node, "tr"));
}

function cellsIn(row: ElementNode, tagName: "th" | "td"): ElementNode[] {
  return row.children.filter((node): node is ElementNode => isElement(node, tagName));
}

function annotateTable(table: ElementNode): void {
  const head = table.children.find((node) => isElement(node, "thead"));
  const headings = rowsIn(head)[0];
  const kinds = headings === undefined ? [] : cellsIn(headings, "th").map((cell) => columnKindOf(textOf(cell)));
  if (headings !== undefined) {
    cellsIn(headings, "th").forEach((cell, column) => {
      cell.properties.dataKind = kinds[column] ?? "text";
    });
  }
  for (const body of table.children.filter((node) => isElement(node, "tbody"))) {
    for (const row of rowsIn(body)) {
      cellsIn(row, "td").forEach((cell, column) => {
        cell.properties.dataKind = kinds[column] ?? "text";
      });
    }
  }
}

function annotate(node: unknown): void {
  for (const child of childrenOf(node)) {
    if (isElement(child, "pre")) {
      for (const code of child.children) if (isElement(code, "code")) code.properties.dataBlock = true;
      continue;
    }
    if (isElement(child, "table")) annotateTable(child);
    annotate(child);
  }
}

/** The rehype plugin: `rehypePlugins={[rehypeAiParts]}`. */
export function rehypeAiParts() {
  return (tree: unknown) => {
    annotate(tree);
    markCodes(tree);
  };
}
