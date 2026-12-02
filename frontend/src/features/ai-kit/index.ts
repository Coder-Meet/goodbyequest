/**
 * The AI kit (map 3.6): what the chat page and the Schedule AI panel share. Import from
 * `@/features/ai-kit`; the folders behind it are private.
 */

// Reply text
export { MarkdownMessage, type MarkdownMessageProps } from "./markdown/MarkdownMessage";
export { sanitizeAiText } from "./text/sanitizeAiText";
export { displayOfTool, type ToolDisplay, toolDisplay, toolSteps } from "./tools/toolDisplay";
export { ToolStepList, type ToolStepListProps } from "./tools/ToolStepList";
export { AdvisorReply, type AdvisorReplyProps, StudentTurn, type StudentTurnProps, type TurnSize } from "./messages/Turns";
export { ConversationSkeleton } from "./messages/ConversationSkeleton";

// Composer and attachments
export { Composer, type ComposerProps, hasContent } from "./composer/Composer";
export { AttachmentChip, type AttachmentChipProps, type AttachmentChipStatus } from "./composer/AttachmentChip";
export { CharCounter, charCountLevel, type CharCountLevel } from "./composer/CharCounter";
export { SendButton } from "./composer/SendButton";
export { DropOverlay } from "./composer/DropOverlay";
export { LockedComposer } from "./composer/LockedComposer";
export { draftAfterCommit, draftAfterFailure } from "./composer/draft";
export { type Attachment, type AttachmentsController, useAttachments, type UseAttachmentsOptions } from "./attachments/useAttachments";
export { ACCEPTED_FILE_TYPES, type AttachmentKind, MAX_FILE_BYTES } from "./attachments/fileRules";

// Sending
export {
  type OutgoingMessage,
  type SendInput,
  type SendResult,
  type SendWithUploads,
  useSendWithUploads,
  type UseSendWithUploadsOptions,
} from "./send/useSendWithUploads";
export { isBusy, type SendFailure, type SendState } from "./send/sendMachine";
export { type AiFailure, type AiLimit, classifyAiFailure, unansweredFailure } from "./send/aiFailure";

// Waiting, errors and limits
export { formatElapsed, WaitingIndicator } from "./status/WaitingIndicator";
export {
  AiFailureRow,
  type AiFailureRowProps,
  ErrorRow,
  type ErrorRowProps,
  failureWords,
  StoppedEarlyNote,
  UnansweredTurnRow,
  UnreadReplyNote,
  WarmUpRow,
} from "./status/ErrorRow";
export { FEW_MESSAGES_LEFT, LimitNotice, type LimitNoticeProps, LimitRow, MessagesLeft } from "./status/LimitNotice";
export { type Assistant, composerCopy, scheduleAiPlaceholder, waitingLabel } from "./copy";

// Proposals
export { ProposalCard, type ProposalCardProps } from "./proposals/ProposalCard";
export type { ProposalTarget } from "./proposals/useProposalCard";
export { type ApplyAttempt, type UndoAttempt, useApplyProposals, type UseApplyProposals } from "./proposals/useApplyProposals";
export type { ProposalRow } from "./proposals/rows";

// What the server does not keep
export {
  type AppliedRecord,
  MAX_OVERLAY_ENTRIES,
  type MessageOverlay,
  type MessageOverlayInput,
  messageOverlayStore,
  overlayKeys,
  type ProposalCardRecord,
  saveMessageOverlay,
  updateProposalCard,
  useMessageOverlay,
} from "./overlay/messageOverlayStore";
