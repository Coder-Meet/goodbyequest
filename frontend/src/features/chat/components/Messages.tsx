import { useNavigate } from "react-router-dom";
import { useSelectedTerm } from "@/api";
import { routes } from "@/app/routes";
import type { ChatMessage } from "@/domain/chat";
import {
  AdvisorReply,
  MarkdownMessage,
  overlayKeys,
  ProposalCard,
  StoppedEarlyNote,
  StudentTurn,
  ToolStepList,
  useMessageOverlay,
  WaitingIndicator,
  waitingLabel,
} from "@/features/ai-kit";
import { coursesMentioned } from "../lib/mentions";
import type { PendingQuestion } from "../lib/conversation";
import { CourseChips } from "./CourseChips";

const SPEAKER = "Advisor";

/**
 * An answer (CH-13, CH-41, CH-42): its Markdown, the lookups it used, chips for the courses it
 * names, and the proposal card. Chips, card and files come from what this browser kept for the
 * message; on another device the text and the lookups are all there is.
 */
export function AdvisorMessage({ message, onAskAgain }: { message: ChatMessage; onAskAgain: (request: string) => void }) {
  const overlay = useMessageOverlay(overlayKeys.chat(message.id));
  const term = useSelectedTerm();
  const navigate = useNavigate();
  const courses = overlay === null ? [] : coursesMentioned(message.content, overlay.courses);
  return (
    <AdvisorReply speaker={SPEAKER} time={message.createdAt}>
      <MarkdownMessage text={message.content} />
      {message.outcome === "stoppedEarly" && <StoppedEarlyNote assistant="chat" answer={message.content} />}
      <ToolStepList calls={message.toolCalls} />
      <CourseChips courses={courses} />
      {overlay !== null && term !== null && (
        <ProposalCard
          overlayKey={overlayKeys.chat(message.id)}
          proposals={overlay.proposals}
          term={{ code: term.code, label: term.label }}
          target={{ kind: "choose", defaultScheduleId: null }}
          proposedAt={message.createdAt}
          onOpenSchedule={(scheduleId) => navigate(routes.schedule(scheduleId))}
          onAskAgain={onAskAgain}
        />
      )}
    </AdvisorReply>
  );
}

/** An answered question shows the files it was sent with, which this browser kept with the answer (CH-34). */
function AnsweredQuestion({ message, replyId }: { message: ChatMessage; replyId: number }) {
  const overlay = useMessageOverlay(overlayKeys.chat(replyId));
  return <StudentTurn text={message.content} time={message.createdAt} attachments={overlay?.attachments ?? []} />;
}

export function StudentMessage({ message, replyId }: { message: ChatMessage; replyId: number | null }) {
  return replyId === null ? <StudentTurn text={message.content} time={message.createdAt} /> : <AnsweredQuestion message={message} replyId={replyId} />;
}

/** The question on its way and the honest wait under it (CH-10, CH-16). */
export function PendingTurn({ question, showText }: { question: PendingQuestion; showText: boolean }) {
  return (
    <>
      {showText && <StudentTurn text={question.text} attachments={question.attachmentNames} />}
      <WaitingIndicator since={question.startedAt} label={waitingLabel.chat} />
    </>
  );
}
