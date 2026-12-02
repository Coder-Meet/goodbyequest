import { memo, useMemo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn";
import { sanitizeAiText } from "../text/sanitizeAiText";
import { markdownComponents, type MarkdownSize } from "./markdownComponents";
import { rehypeAiParts } from "./rehypeAiParts";

export interface MarkdownMessageProps {
  /** The AI's text as the server sent it. Machine blocks are removed before it is drawn. */
  text: string;
  /** `compact` is the Schedule AI panel's 14/20; `default` is the chat's 16/24. */
  size?: MarkdownSize;
  className?: string;
}

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeAiParts];
const COMPONENTS: Record<MarkdownSize, ReturnType<typeof markdownComponents>> = {
  default: markdownComponents("default"),
  compact: markdownComponents("compact"),
};

/**
 * An AI reply's text (CH-38 to CH-40, AI-08): GitHub-flavoured Markdown with headings, lists,
 * quotes, code and tables, in the sheet's own parts. Raw HTML in the text is dropped, never
 * rendered. Renders nothing when only machine blocks were left.
 */
export const MarkdownMessage = memo(function MarkdownMessage({ text, size = "default", className }: MarkdownMessageProps) {
  const cleaned = useMemo(() => sanitizeAiText(text), [text]);
  if (cleaned === "") return null;
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3 break-words", size === "compact" ? "text-ui" : "text-body", className)}>
      <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={COMPONENTS[size]} skipHtml>
        {cleaned}
      </Markdown>
    </div>
  );
});
