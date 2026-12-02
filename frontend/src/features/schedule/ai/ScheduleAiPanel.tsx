import { lazy, Suspense } from "react";
import type { Term } from "@/api";
import { AiIcon } from "@/components/common/icons";
import { StatusMark } from "@/components/common/StatusBadge";
import { LoadingLine } from "@/components/states/Stepper";
import { Button, wrappingLinkClassName } from "@/components/ui/button";
import { flags } from "@/config/flags";
import { limits } from "@/content/limits";
import { MessagesLeft, ProposalCard, WaitingIndicator, waitingLabel } from "@/features/ai-kit";
import { cn } from "@/lib/cn";
import { PanelSection } from "../components/panel/PanelSection";
import type { LatestReply } from "../hooks/useLatestReply";
import { updateScheduleConversation } from "../stores/scheduleAiStore";
import { usePendingAsk } from "./usePendingAsk";

// The conversation brings the Markdown renderer; it loads when the student opens it, not with the week.
const ScheduleAiConversation = lazy(async () => ({ default: (await import("./ScheduleAiConversation")).ScheduleAiConversation }));

export interface ScheduleAiPanelProps {
  scheduleId: number;
  scheduleName: string;
  /** Every schedule's name in the term, sent with each message so the AI can tell them apart (AI-06). */
  scheduleNames: readonly string[];
  term: Term;
  latest: LatestReply;
  /** The conversation is open in the panel (AI-01). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Schedule AI in the side panel (map 2.11; spec f, m.5): closed, the panel's first section shows the
 * last question and its proposal card, or how to start; open, the whole panel is the conversation.
 * Behind `flags.scheduleAi`, which can switch it off in one line (map 4.5).
 */
export function ScheduleAiPanel(props: ScheduleAiPanelProps) {
  if (!flags.scheduleAi) {
    return (
      <PanelSection title="Schedule AI" icon={<AiIcon size={16} />} lead>
        <p className="flex items-baseline gap-2 text-small">
          <StatusMark tone="full" />
          <span>Schedule AI is unavailable right now. {props.scheduleName}, its conflicts, walks and the export work without it.</span>
        </p>
      </PanelSection>
    );
  }
  if (props.open) {
    return (
      <Suspense fallback={<LoadingLine className="px-4 py-4">Opening Schedule AI…</LoadingLine>}>
        <ScheduleAiConversation
          scheduleId={props.scheduleId}
          scheduleName={props.scheduleName}
          scheduleNames={props.scheduleNames}
          term={props.term}
          latest={props.latest}
          onClose={() => props.onOpenChange(false)}
        />
      </Suspense>
    );
  }
  return <ScheduleAiSummary {...props} />;
}

/** The panel's first section while the conversation is closed (spec f: "You asked" and the card). */
function ScheduleAiSummary({ scheduleId, scheduleName, term, latest, onOpenChange }: ScheduleAiPanelProps) {
  const pending = usePendingAsk(scheduleId);
  const data = latest.conversation.data;
  const asked = pending?.message ?? latest.held?.question ?? latest.question?.content ?? null;
  const proposals = latest.overlay?.proposals ?? [];

  return (
    <PanelSection
      title="Schedule AI"
      icon={<AiIcon size={16} />}
      lead
      aside={
        data === undefined ? (
          <>
            <span className="font-mono">{limits.scheduleAiMessagesPerThread}</span> messages per conversation
          </>
        ) : (
          <MessagesLeft remaining={data.messagesRemaining} limit={limits.scheduleAiMessagesPerThread} />
        )
      }
    >
      {asked === null ? (
        <>
          <p className="text-small text-muted-foreground">
            Tell it which courses you need and when you’d rather not have class. It proposes sections for you to approve; nothing changes until you apply.
          </p>
          <Button variant="secondary" className="w-full" onClick={() => onOpenChange(true)}>
            <AiIcon size={16} />
            Ask Schedule AI
          </Button>
        </>
      ) : (
        <>
          <p className="border-l-2 border-border pl-2.5 text-small">
            <span className="text-muted-foreground">You asked: </span>“{asked}”
          </p>
          {pending !== null && <WaitingIndicator since={pending.since} label={waitingLabel.scheduleAi} />}
          {pending === null && latest.overlayKey !== null && proposals.length > 0 && (
            <ProposalCard
              overlayKey={latest.overlayKey}
              proposals={proposals}
              term={term}
              target={{ kind: "fixed", scheduleId }}
              proposedAt={latest.reply?.createdAt ?? null}
              onAskAgain={(request) => {
                updateScheduleConversation(scheduleId, { draft: request });
                onOpenChange(true);
              }}
            />
          )}
          <Button variant="link" className={cn("justify-self-start", wrappingLinkClassName)} onClick={() => onOpenChange(true)}>
            Open the conversation about {scheduleName}
          </Button>
        </>
      )}
    </PanelSection>
  );
}
