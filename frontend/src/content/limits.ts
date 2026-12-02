/**
 * Usage limits the backend enforces, for copy and client-side checks. Settings prefers the live
 * values from GET /api/chat/usage and falls back to these.
 */
export const limits = {
  chatMessagesPerThread: 15,
  scheduleAiMessagesPerThread: 20,
  chatThreads: 30,
  scheduleAiThreads: 30,
  aiSpendUsd: 5,
  watchlistPerTerm: 5,
  filesPerMessage: 5,
  fileSizeMb: 10,
  messageChars: 2000,
} as const;
