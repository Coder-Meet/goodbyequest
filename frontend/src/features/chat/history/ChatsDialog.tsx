import { type ReactNode, useRef, useState } from "react";
import { AddIcon, SearchIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { inputClassName } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { limits } from "@/content/limits";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { ThreadList, type ThreadListProps } from "./ThreadList";

/** The phone shell's breakpoint (spec d.4). */
const PHONE = "(max-width: 767px)";

export interface ChatsDialogProps extends Omit<ThreadListProps, "query" | "onClearSearch" | "onOpen"> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNewChat: () => void;
}

function Title({ count }: { count: number | null }) {
  return (
    <>
      Chats{count !== null && <span className="ml-1.5 font-mono text-small font-normal tabular text-subtle">{count}</span>}
    </>
  );
}

/**
 * All chats (CH-26 to CH-28; spec e, rail: "All chats · 3 of 30" opens it; f, AI Chat): a dialog
 * from 768px up, a sheet on phones. The title search, every thread with delete, and New chat.
 * The search starts empty each time it opens.
 */
export function ChatsDialog({ open, onOpenChange, onNewChat, ...list }: ChatsDialogProps) {
  const onPhone = useMediaQuery(PHONE);
  const sheet = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const count = list.threads.data?.length ?? null;
  const changeOpen = (next: boolean) => {
    if (!next) setQuery("");
    onOpenChange(next);
  };
  const close = () => changeOpen(false);

  const body: ReactNode = (
    <>
      <div className="border-b border-border px-4 py-3">
        <span className="relative block">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chat titles"
            aria-label="Search chat titles"
            className={cn(inputClassName, "pl-[38px] max-tablet:h-11 [&::-webkit-search-cancel-button]:hidden")}
          />
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ThreadList {...list} query={query} onClearSearch={() => setQuery("")} onOpen={close} />
      </div>
      <div className="flex items-center gap-3 border-t border-border px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
        {count !== null && (
          <p className="text-small text-muted-foreground">
            <span className="font-mono tabular">{count}</span> of <span className="font-mono tabular">{limits.chatThreads}</span> chats. Delete old ones
            anytime.
          </p>
        )}
        <Button
          className="ml-auto"
          onClick={() => {
            close();
            onNewChat();
          }}
        >
          <AddIcon size={16} />
          New chat
        </Button>
      </div>
    </>
  );

  const description = "Search chat titles, open a chat, or delete one.";
  if (onPhone) {
    return (
      <Sheet open={open} onOpenChange={changeOpen}>
        <SheetContent
          ref={sheet}
          side="bottom"
          // The sheet itself takes focus, not the search: a focused field would bring up the
          // phone's keyboard over the list the student opened the sheet to read.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            sheet.current?.focus();
          }}
          className="focus:outline-none"
        >
          <div className="flex min-h-[52px] items-center border-b border-border py-2 pl-4 pr-14">
            <SheetTitle>
              <Title count={count} />
            </SheetTitle>
            <SheetDescription className="sr-only">{description}</SheetDescription>
          </div>
          {body}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="flex max-h-[70svh] max-w-[520px] flex-col overflow-hidden">
        <div className="flex min-h-14 items-center border-b border-border py-2 pl-4 pr-14">
          <DialogTitle className="text-title-3 font-semibold">
            <Title count={count} />
          </DialogTitle>
          <DialogDescription className="sr-only">{description}</DialogDescription>
        </div>
        {body}
      </DialogContent>
    </Dialog>
  );
}
