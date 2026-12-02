/**
 * How browsers (and Vite's preload helper) report a lazily loaded file that could not be fetched.
 * In practice: a deploy replaced the file the open tab still refers to (Vercel then answers with
 * index.html, hence the MIME message), or the connection dropped. A reload fixes both.
 */
const CHUNK_LOAD_MESSAGES = [
  "Failed to fetch dynamically imported module", // Chromium
  "error loading dynamically imported module", // Firefox
  "Importing a module script failed", // Safari
  "is not a valid JavaScript MIME type", // Safari, when the server answered with HTML
  "Unable to preload CSS", // Vite
];

export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_LOAD_MESSAGES.some((text) => error.message.includes(text));
}

/** One line about a thrown value, for the console and the collapsed details on error screens. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message === "" ? error.name : `${error.name}: ${error.message}`;
  if (typeof error === "string" && error !== "") return error;
  return "Unknown error";
}
