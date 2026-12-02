import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/api/errors";
import { useAttachments } from "../../attachments/useAttachments";
import { Composer } from "../../composer/Composer";
import { draftAfterCommit, draftAfterFailure } from "../../composer/draft";
import { DropOverlay } from "../../composer/DropOverlay";
import { composerCopy, scheduleAiPlaceholder, waitingLabel } from "../../copy";
import { MarkdownMessage } from "../../markdown/MarkdownMessage";
import { ConversationSkeleton } from "../../messages/ConversationSkeleton";
import { AdvisorReply, StudentTurn } from "../../messages/Turns";
import { ProposalCard } from "../../proposals/ProposalCard";
import { type AiFailure, classifyAiFailure } from "../../send/aiFailure";
import { useSendWithUploads } from "../../send/useSendWithUploads";
import { AiFailureRow, WarmUpRow } from "../../status/ErrorRow";
import { LimitNotice, LimitRow, MessagesLeft } from "../../status/LimitNotice";
import { WaitingIndicator } from "../../status/WaitingIndicator";
import { ToolStepList } from "../../tools/ToolStepList";
import { fakeFile } from "../files";
import {
  ADDS,
  CHAT_TOOLS,
  CS341_ANSWER,
  CS479_SWAP,
  CS479_TABLE,
  EMPTY_TERM,
  LOADING_TERM,
  REFUSED_ADD,
  RETRY_SWAPS,
  SCHEDULE_AI_ANSWER,
  SWAPS,
  TABLE_TOOLS,
  TERM,
  WITH_UNSUPPORTED,
} from "./fixtures";

/**
 * Every state of the AI kit on one page, for review against design/final (chat.html, schedule.html)
 * and for the kit's browser test. `?state=<name>` draws one state the way its prototype screen
 * does; without it, all of them, one after another.
 */

const at = (hours: number, minutes: number) => new Date(2026, 10, 16, hours, minutes);
const noop = () => undefined;

function ChatColumn({ children }: { children: ReactNode }) {
  return <div className="grid max-w-[760px] grid-cols-[minmax(0,1fr)] gap-[22px] px-6 py-6 max-tablet:px-4">{children}</div>;
}

function Panel({ children, composer }: { children: ReactNode; composer?: ReactNode }) {
  return (
    <div className="ml-auto grid min-h-[480px] w-full max-w-[344px] grid-rows-[auto_minmax(0,1fr)_auto] border-l border-border bg-background max-tablet:max-w-none max-tablet:border-l-0">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <p className="text-ui font-medium">Plan A details</p>
        <MessagesLeft remaining={19} limit={20} />
      </div>
      <div className="grid content-start gap-4 px-4 pb-4 pt-1">{children}</div>
      {composer !== undefined && <div className="px-4 pb-4">{composer}</div>}
    </div>
  );
}

interface StaticComposerProps {
  text?: string;
  files?: File[];
  uploaded?: boolean;
  note?: string;
  sendOffReason?: string | null;
  placeholder?: string;
  withAttach?: boolean;
}

/** A composer frozen in one state: its text and files are set once, when it mounts. */
function StaticComposer({ text = "", files = [], uploaded = false, note = composerCopy.chatNote, sendOffReason = null, placeholder = composerCopy.chatPlaceholder, withAttach = true }: StaticComposerProps) {
  const [value, setValue] = useState(text);
  const attachments = useAttachments({ prepare: (file) => Promise.resolve(file) });
  const added = useRef(false);
  const { add } = attachments;
  useEffect(() => {
    if (added.current || files.length === 0) return;
    added.current = true;
    add(files);
  }, [add, files]);
  const uploads = useMemo(
    () => (uploaded ? Object.fromEntries(attachments.items.map((item) => [item.id, "uploaded" as const])) : {}),
    [attachments.items, uploaded],
  );
  return (
    <Composer
      value={value}
      onValueChange={setValue}
      onSend={noop}
      placeholder={placeholder}
      phonePlaceholder={placeholder === composerCopy.chatPlaceholder ? composerCopy.chatPlaceholderPhone : undefined}
      note={note}
      sendOffReason={sendOffReason}
      attachments={withAttach ? attachments : undefined}
      uploads={uploads}
    />
  );
}

const auditPdf = () => [fakeFile("degree-audit.pdf", "application/pdf", 182_000)];

function Cs341Reply({ card }: { card?: ReactNode }) {
  return (
    <AdvisorReply speaker="Advisor" time={at(10, 23)}>
      <MarkdownMessage text={CS341_ANSWER} />
      <ToolStepList calls={CHAT_TOOLS} />
      {card}
    </AdvisorReply>
  );
}

const ask = "Add the 1:00 section and a Friday tutorial that doesn’t clash with it.";

function chatCard(key: string, proposals = SWAPS, term: { code: string; label: string } = TERM) {
  return <ProposalCard overlayKey={`specimen:${key}`} proposals={proposals} term={term} target={{ kind: "choose", defaultScheduleId: 412 }} onOpenSchedule={noop} onAskAgain={noop} />;
}

/** The live conversation: a real send through uploads (images made smaller first) and a canned reply. */
function LiveConversation() {
  const [draft, setDraft] = useState("");
  const attachments = useAttachments();
  const [turns, setTurns] = useState<{ id: number; kind: "you" | "reply"; text: string; files: string[] }[]>([]);
  const [failure, setFailure] = useState<AiFailure | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const nextId = useRef(0);
  const push = (kind: "you" | "reply", text: string, files: string[] = []) => {
    nextId.current += 1;
    const id = nextId.current;
    setTurns((current) => [...current, { id, kind, text, files }]);
  };
  const sender = useSendWithUploads<string>({
    send: async ({ text, attachmentNames }) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (/fail/i.test(text)) throw new ApiError({ kind: "server", status: 500 });
      return `You asked about **${text === "" ? "your files" : text}**. ${attachmentNames.length === 0 ? "No files came with it." : `Read ${attachmentNames.join(", ")}.`}`;
    },
    onCommit: (message) => {
      push("you", message.text, message.attachments.map((item) => item.name));
      setStartedAt(Date.now());
      setDraft((current) => draftAfterCommit(current, message.text));
      attachments.clear(message.attachments);
    },
    onRestore: (message) => {
      setTurns((current) => current.slice(0, -1));
      setDraft((current) => draftAfterFailure(current, message.text));
      attachments.restore(message.attachments);
    },
  });
  const send = async () => {
    setFailure(null);
    const result = await sender.submit({ text: draft, attachments: attachments.items });
    if (result.ok) push("reply", result.reply);
    else if ("failure" in result && result.failure.stage === "send") setFailure(classifyAiFailure(result.failure.error));
  };
  const busy = sender.status === "uploading" || sender.status === "sending";
  return (
    <div {...attachments.dropZone.props} data-live-zone className="relative grid gap-[22px]">
      {turns.map((turn) =>
        turn.kind === "you" ? (
          <StudentTurn key={turn.id} text={turn.text} attachments={turn.files} />
        ) : (
          <AdvisorReply key={turn.id} speaker="Advisor">
            <MarkdownMessage text={turn.text} />
          </AdvisorReply>
        ),
      )}
      {sender.status === "sending" && <WaitingIndicator since={startedAt} label={waitingLabel.chat} />}
      {failure !== null && <AiFailureRow failure={failure} assistant="chat" onRetry={() => void send()} />}
      <Composer
        value={draft}
        onValueChange={setDraft}
        onSend={() => void send()}
        placeholder={composerCopy.chatPlaceholder}
        phonePlaceholder={composerCopy.chatPlaceholderPhone}
        note={composerCopy.chatNote}
        sendOffReason={sender.status === "uploading" ? composerCopy.uploading : sender.status === "sending" ? composerCopy.waitingForReply : null}
        attachments={attachments}
        uploads={sender.uploads}
      />
      <DropOverlay visible={attachments.dropZone.isDragging && !busy} />
    </div>
  );
}

const STATES: Record<string, { title: string; draw: () => ReactNode }> = {
  conversation: {
    title: "A reply with its proposal card",
    draw: () => (
      <ChatColumn>
        <StudentTurn text={ask} time={at(10, 23)} />
        <Cs341Reply card={chatCard("conversation")} />
        <StaticComposer />
      </ChatColumn>
    ),
  },
  compose: {
    title: "Composing, with a file queued and one refused",
    draw: () => (
      <ChatColumn>
        <Cs341Reply card={chatCard("applied")} />
        <StaticComposer
          text="Compare CS 341 with CS 350 for workload. My degree audit is attached."
          files={[...auditPdf(), fakeFile("notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")]}
          note={composerCopy.chatPdfNote}
        />
      </ChatColumn>
    ),
  },
  waiting: {
    title: "Waiting for a reply",
    draw: () => (
      <ChatColumn>
        <StudentTurn text="Compare CS 341 with CS 350 for workload. My degree audit is attached." attachments={["degree-audit.pdf"]} />
        <WaitingIndicator since={Date.now() - 14_000} label={waitingLabel.chat} />
        <StaticComposer text="And which of the two has fewer assignments?" sendOffReason={composerCopy.waitingForReply} />
      </ChatColumn>
    ),
  },
  error: {
    title: "A failed reply, the message back in the box",
    draw: () => (
      <ChatColumn>
        <Cs341Reply />
        <AiFailureRow failure={{ kind: "error" }} assistant="chat" fileCount={1} onRetry={noop} />
        <StaticComposer text="Compare CS 341 with CS 350 for workload. My degree audit is attached." files={auditPdf()} uploaded />
      </ChatColumn>
    ),
  },
  timeout: {
    title: "A timeout, after checking for a late reply",
    draw: () => (
      <ChatColumn>
        <AiFailureRow failure={{ kind: "timeout" }} assistant="chat" onRetry={noop} />
        <StaticComposer text="Compare CS 341 with CS 350 for workload. My degree audit is attached." files={auditPdf()} uploaded />
      </ChatColumn>
    ),
  },
  warmup: {
    title: "The advisor warming up",
    draw: () => (
      <ChatColumn>
        <WarmUpRow onSendAgain={noop} />
        <StaticComposer text="Compare CS 341 with CS 350 for workload. My degree audit is attached." files={auditPdf()} uploaded />
      </ChatColumn>
    ),
  },
  limit: {
    title: "The 15-message limit, the moment it is reached",
    draw: () => (
      <ChatColumn>
        <div className="flex justify-end">
          <MessagesLeft remaining={0} limit={15} />
        </div>
        <LimitRow message="This conversation has reached its 15-message limit. Please start a new chat to continue." />
        <LimitNotice limit="threadMessages" assistant="chat" draftKept={{ fileCount: 1 }} onStartNew={noop} />
      </ChatColumn>
    ),
  },
  locked: {
    title: "A full thread opened later",
    draw: () => (
      <ChatColumn>
        <LimitNotice limit="threadLocked" assistant="chat" onStartNew={noop} />
      </ChatColumn>
    ),
  },
  budget: {
    title: "The $5.00 budget spent",
    draw: () => (
      <ChatColumn>
        <LimitNotice limit="budget" assistant="chat" />
        <LimitNotice limit="threadCount" assistant="chat" onOpenHistory={noop} />
      </ChatColumn>
    ),
  },
  "proposal-loading": { title: "The card waiting for schedules", draw: () => <ChatColumn>{chatCard("loading", ADDS, LOADING_TERM)}</ChatColumn> },
  "proposal-none": { title: "No schedule in the term", draw: () => <ChatColumn>{chatCard("none", ADDS, EMPTY_TERM)}</ChatColumn> },
  "proposal-unsupported": { title: "A change the app cannot make", draw: () => <ChatColumn>{chatCard("unsupported", WITH_UNSUPPORTED)}</ChatColumn> },
  "proposal-clash": { title: "Fit, clash and a second section", draw: () => <ChatColumn>{chatCard("clash", ADDS)}</ChatColumn> },
  "apply-partial": { title: "Partly applied", draw: () => <ChatColumn>{chatCard("partial")}</ChatColumn> },
  "apply-not-saved": { title: "Partly applied, P2 not saved: Try P2 again", draw: () => <ChatColumn>{chatCard("partial-not-saved", RETRY_SWAPS)}</ChatColumn> },
  "apply-retry": { title: "Apply, then Try P2 again", draw: () => <ChatColumn>{chatCard("retry", RETRY_SWAPS)}</ChatColumn> },
  "apply-conflict": { title: "Applied, with a new conflict", draw: () => <ChatColumn>{chatCard("conflict", ADDS)}</ChatColumn> },
  "apply-refused": { title: "Every change refused: press Apply P1", draw: () => <ChatColumn>{chatCard("refused", REFUSED_ADD)}</ChatColumn> },
  table: {
    title: "A table of sections, a quote and a heading",
    draw: () => (
      <ChatColumn>
        <StudentTurn text="ok and how full is it right now" time={at(20, 15)} />
        <AdvisorReply speaker="Advisor" time={at(20, 15)}>
          <MarkdownMessage text={CS479_TABLE} />
          <ToolStepList calls={TABLE_TOOLS} />
        </AdvisorReply>
      </ChatColumn>
    ),
  },
  "schedule-ai": {
    title: "Schedule AI: a reply and its card",
    draw: () => (
      <Panel composer={<StaticComposer placeholder={scheduleAiPlaceholder("Plan A")} note={composerCopy.scheduleAiNote} withAttach={false} />}>
        <StudentTurn size="compact" text="Can you fix the conflict between CS 479 and my MATH 135 tutorial?" />
        <AdvisorReply size="compact" speaker="Schedule AI">
          <MarkdownMessage size="compact" text={SCHEDULE_AI_ANSWER} />
          <ToolStepList calls={CHAT_TOOLS} label="What Schedule AI looked up" />
          <ProposalCard overlayKey="specimen:schedule-ai" proposals={CS479_SWAP} term={TERM} target={{ kind: "fixed", scheduleId: 412 }} />
        </AdvisorReply>
      </Panel>
    ),
  },
  "schedule-ai-waiting": {
    title: "Schedule AI: waiting",
    draw: () => (
      <Panel composer={<StaticComposer placeholder={scheduleAiPlaceholder("Plan A")} sendOffReason={composerCopy.waitingForReply} withAttach={false} />}>
        <StudentTurn size="compact" text="Can you fix the conflict between CS 479 and my MATH 135 tutorial?" />
        <WaitingIndicator since={Date.now() - 9_000} label={waitingLabel.scheduleAi} />
      </Panel>
    ),
  },
  "schedule-ai-loading": {
    title: "Schedule AI: a conversation loading",
    draw: () => (
      <Panel
        composer={<StaticComposer placeholder={scheduleAiPlaceholder("Plan A")} sendOffReason={composerCopy.threadLoading} withAttach={false} />}
      >
        <ConversationSkeleton speaker="Schedule AI" size="compact" />
      </Panel>
    ),
  },
  "schedule-ai-error": {
    title: "Schedule AI: unavailable",
    draw: () => (
      <Panel
        composer={
          <StaticComposer text="Can you fix the conflict between CS 479 and my MATH 135 tutorial?" placeholder={scheduleAiPlaceholder("Plan A")} note={composerCopy.scheduleAiNote} withAttach={false} />
        }
      >
        <AiFailureRow failure={{ kind: "unavailable" }} assistant="scheduleAi" scheduleName="Plan A" onRetry={noop} />
      </Panel>
    ),
  },
  "schedule-ai-limit": {
    title: "Schedule AI: read-only and budget",
    draw: () => (
      <Panel composer={<LimitNotice limit="threadLocked" assistant="scheduleAi" note="You can still apply P1." onStartNew={noop} />}>
        <LimitNotice limit="budget" assistant="scheduleAi" scheduleName="Plan A" />
      </Panel>
    ),
  },
  "schedule-ai-applied": {
    title: "Schedule AI: applied",
    draw: () => (
      <Panel>
        <ProposalCard overlayKey="specimen:schedule-ai-applied" proposals={CS479_SWAP} term={TERM} target={{ kind: "fixed", scheduleId: 412 }} />
      </Panel>
    ),
  },
  drop: {
    title: "Files dragged over the conversation",
    draw: () => (
      <div className="relative">
        <ChatColumn>
          <StudentTurn text={ask} time={at(10, 23)} />
          <StaticComposer />
        </ChatColumn>
        <DropOverlay visible />
      </div>
    ),
  },
  live: {
    title: "Live: send with uploads",
    draw: () => (
      <ChatColumn>
        <LiveConversation />
      </ChatColumn>
    ),
  },
};

export function Specimen({ state }: { state: string | null }) {
  const one = state === null ? undefined : STATES[state];
  if (one !== undefined) return <main className="min-h-dvh bg-background text-foreground">{one.draw()}</main>;
  return (
    <main className="min-h-dvh bg-background pb-24 text-foreground">
      <h1 className="px-6 pt-8 text-title-2 max-tablet:px-4">AI kit</h1>
      {Object.entries(STATES).map(([name, { title, draw }]) => (
        <section key={name} aria-labelledby={`state-${name}`} data-state={name} className="mt-8 border-t border-border pt-4">
          <h2 id={`state-${name}`} className="px-6 text-ui font-semibold max-tablet:px-4">
            {title} <span className="font-mono text-small font-normal text-subtle">?state={name}</span>
          </h2>
          {draw()}
        </section>
      ))}
    </main>
  );
}
