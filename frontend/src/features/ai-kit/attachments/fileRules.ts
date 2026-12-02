import { limits } from "@/content/limits";

/**
 * What can be attached to a message (CH-35, AI-14, AI-15): PDFs and four image types, each up to
 * 10 MB, at most five per message. The upload endpoint refuses anything else, so files are checked
 * when they are added and named in a sentence, never dropped silently or refused at send time.
 */

export type AttachmentKind = "pdf" | "image";

const JPEG_TYPES = ["image/jpeg", "image/jpg", "image/pjpeg"];

/** By extension, the types a browser may report for the file. */
const MIME_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  ["pdf", ["application/pdf"]],
  ["png", ["image/png"]],
  ["jpg", JPEG_TYPES],
  ["jpeg", JPEG_TYPES],
  ["webp", ["image/webp"]],
  ["gif", ["image/gif"]],
]);

/** For the file picker's `accept`. */
export const ACCEPTED_FILE_TYPES = [...MIME_TYPES.keys()].map((extension) => `.${extension}`).join(",");

export const MAX_FILE_BYTES = limits.fileSizeMb * 1024 * 1024;

type FileCheck = { ok: true; kind: AttachmentKind } | { ok: false; reason: "type" | "size" | "empty" };

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

/**
 * Whether a file can be sent. The name's extension decides the type; a browser-reported type that
 * contradicts it (a program renamed to .pdf) is refused. An empty reported type is allowed, because
 * some browsers report none for PDFs.
 */
export function checkFile(file: Pick<File, "name" | "type" | "size">): FileCheck {
  const extension = extensionOf(file.name);
  const mimeTypes = MIME_TYPES.get(extension);
  if (mimeTypes === undefined) return { ok: false, reason: "type" };
  const reported = file.type.toLowerCase();
  if (reported !== "" && !mimeTypes.includes(reported)) return { ok: false, reason: "type" };
  if (file.size === 0) return { ok: false, reason: "empty" };
  if (file.size > MAX_FILE_BYTES) return { ok: false, reason: "size" };
  return { ok: true, kind: extension === "pdf" ? "pdf" : "image" };
}

/** The file's type as printed on its chip: "PDF", "PNG", "JPG", "WEBP", "GIF". */
export function fileKeyOf(name: string): string {
  const extension = extensionOf(name);
  return extension === "jpeg" ? "JPG" : extension.toUpperCase();
}
