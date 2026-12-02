/**
 * The AI's text as a student should read it (CH-40, AI-08). The model sometimes leaves machine
 * instructions in its answer: `<<ACTION: …>>` tags, ```schedule_changes``` blocks, and JSON (fenced
 * or bare) holding `schedule_changes`. The proposals already arrive as data, so these are removed.
 * Ordinary code blocks and prose with braces are kept.
 */

const ACTION_TAG = /<<\s*ACTION\s*:[\s\S]*?>>/gi;
/** A fenced block: the info string, then the body up to the closing fence or the end of the text. */
const FENCED_BLOCK = /```[ \t]*([^\n`]*)\n?([\s\S]*?)(?:```|$)/g;
const MACHINE_KEY = /"schedule_changes"\s*:/;

function isMachineFence(info: string, body: string): boolean {
  const language = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (language === "schedule_changes") return true;
  return (language === "json" || language === "") && MACHINE_KEY.test(body);
}

function removeMachineFences(text: string): string {
  return text.replace(FENCED_BLOCK, (block, info: string, body: string) => (isMachineFence(info, body) ? "" : block));
}

/** The index just past the `}` that closes the object opened at `start`, or -1 when it never closes. */
function objectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

/** Bare JSON objects that hold `schedule_changes` anywhere inside them, removed whole. */
function removeMachineObjects(text: string): string {
  let result = "";
  let cursor = 0;
  let open = text.indexOf("{");
  while (open !== -1) {
    const end = objectEnd(text, open);
    if (end === -1) break;
    if (MACHINE_KEY.test(text.slice(open, end))) {
      result += text.slice(cursor, open);
      cursor = end;
    }
    open = text.indexOf("{", end);
  }
  return result + text.slice(cursor);
}

export function sanitizeAiText(text: string): string {
  const cleaned = removeMachineObjects(removeMachineFences(text.replace(ACTION_TAG, "")))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // What is left when the model wrote "json" before a block that was removed.
  return /^json:?$/i.test(cleaned) ? "" : cleaned;
}
