import { limits } from "@/content/limits";
import { listNames } from "../text/listNames";

/**
 * Why files were not attached, one sentence per reason (CH-35, AI-15; copy deck: "notes.docx
 * wasn't attached. PDF, PNG, JPG, WEBP or GIF, up to 10MB.").
 */

export type RejectionReason = "unsupported" | "empty" | "tooMany" | "duplicate";

export interface Rejection {
  reason: RejectionReason;
  names: string[];
}

const WHAT_FITS = `PDF, PNG, JPG, WEBP or GIF, up to ${limits.fileSizeMb}MB.`;

export function rejectionSentence({ reason, names }: Rejection): string {
  const one = names.length === 1;
  const who = listNames(names);
  const notAttached = `${who} ${one ? "wasn’t" : "weren’t"} attached.`;
  switch (reason) {
    case "unsupported":
      return `${notAttached} ${WHAT_FITS}`;
    case "empty":
      return `${notAttached} ${one ? "The file is" : "The files are"} empty.`;
    case "tooMany":
      return `${notAttached} Up to ${limits.filesPerMessage} files per message.`;
    case "duplicate":
      return `${who} ${one ? "is" : "are"} already attached.`;
  }
}
