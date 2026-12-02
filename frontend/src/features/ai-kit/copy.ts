import { limits } from "@/content/limits";
import { contactMailto, links } from "@/content/links";

/**
 * The kit's sentences for the two AI surfaces, in one place (DESIGN-SPEC i, the AI Chat and
 * Schedule copy). Chat is the advisor; Schedule AI talks about one schedule, named in its sentences.
 */

export type Assistant = "chat" | "scheduleAi";

export const composerCopy = {
  chatNote: "Answers can be wrong; check with UW before you enrol.",
  chatPdfNote: "PDFs are read from the start, about the first 10 pages.",
  scheduleAiNote: "Schedule AI can be wrong. Nothing changes until you apply it.",
  chatPlaceholder: "Ask about courses, sections or your schedule",
  /** Under 768px (`Composer`'s `phonePlaceholder`). */
  chatPlaceholderPhone: "Ask a question",
  /** Why Send is off: shown in place of the note. */
  waitingForReply: "Send is off while a reply is on its way. You can keep typing.",
  uploading: "Send is off while your files upload.",
  threadLoading: "Send waits until the conversation has loaded. You can start typing.",
} as const;

/** "Ask about Plan A", or "Select a schedule first" while there is none to ask about (AI-03). */
export const scheduleAiPlaceholder = (scheduleName: string | null) => (scheduleName === null ? "Select a schedule first" : `Ask about ${scheduleName}`);

export const waitingLabel: Record<Assistant, string> = {
  chat: "Waiting for a reply",
  scheduleAi: "Waiting for Schedule AI",
};

/** The drop overlay's two lines, as CH-34 words them. */
export const dropCopy = {
  title: "Drop files to attach",
  detail: `Images and PDFs supported (max ${limits.fileSizeMb}MB)`,
} as const;

export const contactCopy = {
  emailLabel: `Email ${links.contactEmail}`,
  href: contactMailto("AI usage limit"),
} as const;

/** "Your message", "Your message and file", "Your question and files" (the copy deck's error and limit lines). */
export function yourDraft(assistant: Assistant, fileCount: number): string {
  const what = assistant === "chat" ? "Your message" : "Your question";
  if (fileCount === 0) return what;
  return `${what} and ${fileCount === 1 ? "file" : "files"}`;
}

/** "Upload failed: <reason>" (AI-05, CH-08). */
export const uploadFailed = (reason: string) => `Upload failed: ${reason}`;
