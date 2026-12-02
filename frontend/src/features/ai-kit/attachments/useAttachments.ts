import { type ChangeEvent, type ClipboardEvent, type DragEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { limits } from "@/content/limits";
import { downscaleImage } from "./downscaleImage";
import { ACCEPTED_FILE_TYPES, type AttachmentKind, checkFile } from "./fileRules";
import { type Rejection, type RejectionReason, rejectionSentence } from "./rejections";

/** A file waiting in the composer. */
export interface Attachment {
  /** Unique within the composer, for keys and upload progress. */
  id: string;
  /** As the student picked it. */
  name: string;
  kind: AttachmentKind;
  file: File;
  /**
   * The file to upload: the same file, or a smaller copy of a large image. Started when the file is
   * added and settled once, so every send attempt uploads the same File object (and the upload
   * cache skips a file that already went up, CH-09).
   */
  prepared: Promise<File>;
}

export interface UseAttachmentsOptions {
  /** At most this many files per message (default 5, map limits). */
  max?: number;
  /** Turns a picked file into the one to upload. Images are made smaller by default. */
  prepare?: (file: File, kind: AttachmentKind) => Promise<File>;
}

export interface AttachmentsController {
  items: readonly Attachment[];
  /** Why the last files added were not all attached, one sentence per reason. */
  rejections: readonly string[];
  /** Adds files from any source; the ones that cannot be sent are named in `rejections`. */
  add: (files: Iterable<File>) => void;
  remove: (id: string) => void;
  /**
   * Takes files out once their message has gone: the ones given (`message.attachments`), so a file
   * added while they uploaded stays for the next message; with no argument, every file (New chat).
   */
  clear: (sent?: readonly Attachment[]) => void;
  /**
   * Puts a failed message's files back, ahead of any added since. They keep their ids, so their
   * upload status holds; any beyond the five are named in `rejections`.
   */
  restore: (items: readonly Attachment[]) => void;
  /** Opens the file picker. */
  openPicker: () => void;
  /** Spread on a hidden `<input>` that the picker opens. */
  inputProps: {
    ref: RefObject<HTMLInputElement>;
    type: "file";
    multiple: true;
    accept: string;
    hidden: true;
    tabIndex: -1;
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  };
  /** For the composer: pasted files (a screenshot) are attached. */
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  /** Spread `props` on the element files can be dropped on; show `DropOverlay` while `isDragging`. */
  dropZone: {
    isDragging: boolean;
    props: {
      onDragEnter: (event: DragEvent<HTMLElement>) => void;
      onDragOver: (event: DragEvent<HTMLElement>) => void;
      onDragLeave: (event: DragEvent<HTMLElement>) => void;
      onDrop: (event: DragEvent<HTMLElement>) => void;
    };
  };
}

interface AttachmentsState {
  items: readonly Attachment[];
  rejections: readonly string[];
}

const EMPTY: AttachmentsState = { items: [], rejections: [] };

const prepareAttachment = (file: File, kind: AttachmentKind) => (kind === "image" ? downscaleImage(file) : Promise.resolve(file));

const sameFile = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

const carriesFiles = (transfer: DataTransfer | null) => transfer !== null && Array.from(transfer.types).includes("Files");

/**
 * The files queued for one message (map 3.6; CH-34, CH-35, AI-14, AI-15): picked, dropped or
 * pasted, checked as they come in (type, 10 MB, five at most, no repeats), with the refused ones
 * named. While it is mounted, a file dropped anywhere else on the page is ignored instead of making
 * the browser open it.
 */
export function useAttachments({ max = limits.filesPerMessage, prepare = prepareAttachment }: UseAttachmentsOptions = {}): AttachmentsController {
  const [state, setState] = useState<AttachmentsState>(EMPTY);
  // The newest state, for handlers that run twice before React re-renders (two quick drops).
  const latest = useRef(state);
  const commit = useCallback((next: AttachmentsState) => {
    latest.current = next;
    setState(next);
  }, []);
  const nextId = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [isDragging, setDragging] = useState(false);

  const add = useCallback(
    (files: Iterable<File>) => {
      const items = [...latest.current.items];
      const refused = new Map<RejectionReason, string[]>();
      const refuse = (reason: RejectionReason, name: string) => refused.set(reason, [...(refused.get(reason) ?? []), name]);
      for (const file of files) {
        const check = checkFile(file);
        if (!check.ok) refuse(check.reason === "empty" ? "empty" : "unsupported", file.name);
        else if (items.some((item) => sameFile(item.file, file))) refuse("duplicate", file.name);
        else if (items.length >= max) refuse("tooMany", file.name);
        else {
          nextId.current += 1;
          items.push({ id: `attachment-${nextId.current}`, name: file.name, kind: check.kind, file, prepared: prepare(file, check.kind) });
        }
      }
      const rejections = [...refused].map(([reason, names]): Rejection => ({ reason, names })).map(rejectionSentence);
      commit({ items, rejections });
    },
    [commit, max, prepare],
  );

  const remove = useCallback((id: string) => commit({ items: latest.current.items.filter((item) => item.id !== id), rejections: [] }), [commit]);
  const clear = useCallback(
    (sent?: readonly Attachment[]) => {
      if (sent === undefined) {
        commit(EMPTY);
        return;
      }
      const gone = new Set(sent.map((item) => item.id));
      commit({ items: latest.current.items.filter((item) => !gone.has(item.id)), rejections: [] });
    },
    [commit],
  );
  const restore = useCallback(
    (items: readonly Attachment[]) => {
      const since = latest.current.items.filter((item) => !items.some((back) => back.id === item.id || sameFile(back.file, item.file)));
      const all = [...items, ...since];
      const extra = all.slice(max).map((item) => item.name);
      commit({ items: all.slice(0, max), rejections: extra.length === 0 ? [] : [rejectionSentence({ reason: "tooMany", names: extra })] });
    },
    [commit, max],
  );
  const openPicker = useCallback(() => inputRef.current?.click(), []);

  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      add(Array.from(event.target.files ?? []));
      // Picking the same file again after removing it must fire another change.
      event.target.value = "";
    },
    [add],
  );

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLElement>) => {
      const files = Array.from(event.clipboardData.files);
      if (files.length === 0) return;
      add(files);
      // A pasted screenshot has no text; pasted text that also carries a file keeps its text.
      if (event.clipboardData.getData("text/plain") === "") event.preventDefault();
    },
    [add],
  );

  const dropZoneProps = useMemo(
    () => ({
      onDragEnter: (event: DragEvent<HTMLElement>) => {
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!carriesFiles(event.dataTransfer)) return;
        // Entering a child fires a leave for the parent first; only the last leave counts.
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        add(Array.from(event.dataTransfer.files));
      },
    }),
    [add],
  );

  useEffect(() => {
    const ignoreStrayDrop = (event: globalThis.DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.type === "drop") {
        dragDepth.current = 0;
        setDragging(false);
      }
    };
    window.addEventListener("dragover", ignoreStrayDrop);
    window.addEventListener("drop", ignoreStrayDrop);
    return () => {
      window.removeEventListener("dragover", ignoreStrayDrop);
      window.removeEventListener("drop", ignoreStrayDrop);
    };
  }, []);

  return useMemo<AttachmentsController>(
    () => ({
      items: state.items,
      rejections: state.rejections,
      add,
      remove,
      clear,
      restore,
      openPicker,
      inputProps: { ref: inputRef, type: "file", multiple: true, accept: ACCEPTED_FILE_TYPES, hidden: true, tabIndex: -1, onChange },
      onPaste,
      dropZone: { isDragging, props: dropZoneProps },
    }),
    [state, add, remove, clear, restore, openPicker, onChange, onPaste, isDragging, dropZoneProps],
  );
}
