import { ArrowRightIcon } from "@/components/common/icons";
import { limits } from "@/content/limits";

/** The six quick prompts (CH-01), in this order. */
export const QUICK_PROMPTS = [
  "What are easy breadth electives?",
  "Show me CS courses about AI",
  "Help me build a schedule for next term",
  "Who teaches CS 135?",
  "What are bird courses at Waterloo?",
  "Compare CS 341 vs CS 350",
] as const;

const Num = ({ children }: { children: string }) => <span className="font-mono tabular">{children}</span>;

/**
 * The new chat (CH-01; spec f, AI Chat `#new`): what the advisor reads, six quick prompts that send
 * at once (CH-05), and the limits. Prompts are off while sending is; the composer says why.
 */
export function Welcome({ onPrompt, disabled }: { onPrompt: (prompt: string) => void; disabled: boolean }) {
  return (
    <div className="grid max-w-[720px] gap-3.5 pb-7 pt-8 max-tablet:pt-5">
      <h3 className="max-w-[24ch] text-balance text-title-2 font-medium">Ask about courses, sections, professors or your week.</h3>
      <p className="max-w-[60ch] text-pretty text-body text-muted-foreground">
        Answers come from UW’s course catalogue, live class schedules, course outlines, and UW Flow reviews and ratings. Attach a transcript or degree
        audit as a PDF and it reads that too.
      </p>
      <ul aria-label="Quick prompts" className="mt-3.5 border-t-2 border-ink">
        {QUICK_PROMPTS.map((prompt) => (
          <li key={prompt}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPrompt(prompt)}
              className="flex min-h-[52px] w-full items-center justify-between gap-3 border-b border-border px-1 text-left text-[0.9375rem] transition-[background-color,padding] duration-base ease-settle ui-hover:bg-muted ui-hover:pl-2.5 focus-visible:outline-offset-[-2px] disabled:cursor-not-allowed disabled:text-subtle disabled:ui-hover:bg-transparent disabled:ui-hover:pl-1"
            >
              <span>{prompt}</span>
              <ArrowRightIcon size={16} />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-10 text-small text-subtle">
        <Num>{String(limits.chatMessagesPerThread)}</Num> messages per thread · <Num>{String(limits.chatThreads)}</Num> threads · a{" "}
        <Num>{`$${limits.aiSpendUsd.toFixed(2)}`}</Num> AI budget per account
      </p>
    </div>
  );
}
