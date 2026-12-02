import { act, renderHook } from "@testing-library/react";
import type { ChangeEvent, ClipboardEvent, DragEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { fakeFile } from "../testing/files";
import type { AttachmentKind } from "./fileRules";
import { useAttachments } from "./useAttachments";

const MB = 1024 * 1024;
const pdf = (name: string, size = 1000) => fakeFile(name, "application/pdf", size);
const png = (name: string, size = 1000) => fakeFile(name, "image/png", size);

function setup() {
  const prepare = vi.fn((file: File, kind: AttachmentKind) => Promise.resolve(kind === "image" ? fakeFile(`small-${file.name}`, "image/jpeg") : file));
  const hook = renderHook(() => useAttachments({ prepare }));
  return { ...hook, prepare, current: () => hook.result.current };
}

/*
 * The events below are React's synthetic events cut down to the fields the handlers read. jsdom has
 * no DataTransfer and no clipboard, so a real event cannot carry files; each helper builds the plain
 * object and casts it once, here, to the event type the handler is declared with.
 */

function dragEvent(files: File[] = [], types: string[] = ["Files"]) {
  const preventDefault = vi.fn();
  const event = { dataTransfer: { types, files, dropEffect: "none" }, preventDefault } as unknown as DragEvent<HTMLElement>;
  return { event, preventDefault };
}

function pasteEvent(files: File[], text: string) {
  const preventDefault = vi.fn();
  const event = {
    clipboardData: { files, getData: (type: string) => (type === "text/plain" ? text : "") },
    preventDefault,
  } as unknown as ClipboardEvent<HTMLElement>;
  return { event, preventDefault };
}

function pickEvent(files: File[]) {
  const target = { files, value: `C:\\fakepath\\${files[0]?.name ?? ""}` };
  return { event: { target } as unknown as ChangeEvent<HTMLInputElement>, target };
}

/** A drop on the window, outside the drop zone, as the browser sends it; jsdom's Event takes the DataTransfer stand-in. */
function windowDrop(): boolean {
  const event = new Event("drop", { cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [] } });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("useAttachments (map 3.6; CH-34, CH-35, AI-14, AI-15)", () => {
  it("queues PDFs and images in the order they came, and prepares each once", () => {
    const { current, prepare } = setup();
    act(() => current().add([pdf("audit.pdf"), png("timetable.png")]));
    expect(current().items.map((item) => [item.name, item.kind])).toEqual([
      ["audit.pdf", "pdf"],
      ["timetable.png", "image"],
    ]);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare).toHaveBeenLastCalledWith(expect.objectContaining({ name: "timetable.png" }), "image");
    expect(current().rejections).toEqual([]);
  });

  it("names the files it refuses, by reason, instead of dropping them silently (BUG-54)", () => {
    const { current } = setup();
    act(() => current().add([fakeFile("notes.docx", "application/msword"), png("huge.png", 11 * MB), pdf("blank.pdf", 0), pdf("ok.pdf")]));
    expect(current().items.map((item) => item.name)).toEqual(["ok.pdf"]);
    expect(current().rejections).toEqual([
      "notes.docx and huge.png weren’t attached. PDF, PNG, JPG, WEBP or GIF, up to 10MB.",
      "blank.pdf wasn’t attached. The file is empty.",
    ]);
  });

  it("keeps at most five and names the extra ones, also across several adds", () => {
    const { current } = setup();
    act(() => current().add([pdf("1.pdf"), pdf("2.pdf"), pdf("3.pdf")]));
    act(() => current().add([pdf("4.pdf"), pdf("5.pdf"), pdf("6.pdf"), pdf("7.pdf")]));
    expect(current().items).toHaveLength(5);
    expect(current().rejections).toEqual(["6.pdf and 7.pdf weren’t attached. Up to 5 files per message."]);
  });

  it("counts two adds that land before a re-render against the same five", () => {
    const { current } = setup();
    act(() => {
      current().add([pdf("1.pdf"), pdf("2.pdf"), pdf("3.pdf")]);
      current().add([pdf("4.pdf"), pdf("5.pdf"), pdf("6.pdf")]);
    });
    expect(current().items.map((item) => item.name)).toEqual(["1.pdf", "2.pdf", "3.pdf", "4.pdf", "5.pdf"]);
  });

  it("does not attach the same file twice", () => {
    const { current } = setup();
    const file = pdf("audit.pdf");
    act(() => current().add([file]));
    act(() => current().add([file]));
    expect(current().items).toHaveLength(1);
    expect(current().rejections).toEqual(["audit.pdf is already attached."]);
  });

  it("removes one file, clears all, and restores files with their ids", () => {
    const { current } = setup();
    act(() => current().add([pdf("a.pdf"), pdf("b.pdf")]));
    const [first, second] = current().items;
    act(() => current().remove(first?.id ?? ""));
    expect(current().items.map((item) => item.name)).toEqual(["b.pdf"]);
    act(() => current().clear());
    expect(current().items).toEqual([]);
    act(() => current().restore(second === undefined ? [] : [second]));
    expect(current().items[0]?.id).toBe(second?.id);
  });

  it("takes out only the files a message sent, keeping one added while they uploaded", () => {
    const { current } = setup();
    act(() => current().add([pdf("a.pdf"), pdf("b.pdf")]));
    const sent = current().items;
    act(() => current().add([pdf("c.pdf")]));
    act(() => current().clear(sent));
    expect(current().items.map((item) => item.name)).toEqual(["c.pdf"]);
  });

  it("puts a failed message’s files back ahead of files added since, once each, and names any beyond five", () => {
    const { current } = setup();
    act(() => current().add([pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")]));
    const failed = current().items;
    act(() => current().clear(failed));
    act(() => current().add([pdf("d.pdf"), pdf("a.pdf"), pdf("e.pdf"), pdf("f.pdf")]));
    act(() => current().restore(failed));
    expect(current().items.map((item) => item.name)).toEqual(["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"]);
    expect(
      current()
        .items.slice(0, 3)
        .map((item) => item.id),
    ).toEqual(failed.map((item) => item.id));
    expect(current().rejections).toEqual(["f.pdf wasn’t attached. Up to 5 files per message."]);
  });

  it("clears the refusal sentence once the student removes a file", () => {
    const { current } = setup();
    act(() => current().add([pdf("a.pdf"), fakeFile("x.exe", "")]));
    act(() => current().remove(current().items[0]?.id ?? ""));
    expect(current().rejections).toEqual([]);
  });

  it("attaches files picked in the file picker and resets it, so the same file can be picked again", () => {
    const { current } = setup();
    const { event, target } = pickEvent([pdf("audit.pdf")]);
    act(() => current().inputProps.onChange(event));
    expect(current().items.map((item) => item.name)).toEqual(["audit.pdf"]);
    expect(target.value).toBe("");
    expect(current().inputProps.accept).toBe(".pdf,.png,.jpg,.jpeg,.webp,.gif");
  });

  it("attaches a pasted screenshot and keeps the paste out of the text box", () => {
    const { current } = setup();
    const screenshot = pasteEvent([png("image.png")], "");
    act(() => current().onPaste(screenshot.event));
    expect(current().items.map((item) => item.name)).toEqual(["image.png"]);
    expect(screenshot.preventDefault).toHaveBeenCalledOnce();
  });

  it("leaves pasted text to the text box, also when the paste carries a file with it", () => {
    const { current } = setup();
    const words = pasteEvent([], "plain words");
    act(() => current().onPaste(words.event));
    expect(words.preventDefault).not.toHaveBeenCalled();
    expect(current().items).toEqual([]);
    // Copying a cell from a spreadsheet or a picture with its caption puts both on the clipboard.
    const both = pasteEvent([png("table.png")], "CS 341 LEC 001");
    act(() => current().onPaste(both.event));
    expect(current().items.map((item) => item.name)).toEqual(["table.png"]);
    expect(both.preventDefault).not.toHaveBeenCalled();
  });

  it("shows the drop overlay while files are dragged over, without flickering over children", () => {
    const { current } = setup();
    const { props } = current().dropZone;
    act(() => props.onDragEnter(dragEvent().event));
    act(() => props.onDragEnter(dragEvent().event));
    act(() => props.onDragLeave(dragEvent().event));
    expect(current().dropZone.isDragging).toBe(true);
    act(() => props.onDragLeave(dragEvent().event));
    expect(current().dropZone.isDragging).toBe(false);
  });

  it("attaches dropped files, and ignores a drag that carries no files", () => {
    const { current } = setup();
    const text = dragEvent([], ["text/plain"]);
    act(() => current().dropZone.props.onDragEnter(text.event));
    expect(current().dropZone.isDragging).toBe(false);
    expect(text.preventDefault).not.toHaveBeenCalled();
    const drop = dragEvent([pdf("audit.pdf")]);
    act(() => current().dropZone.props.onDragEnter(dragEvent().event));
    act(() => current().dropZone.props.onDrop(drop.event));
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(current().dropZone.isDragging).toBe(false);
    expect(current().items.map((item) => item.name)).toEqual(["audit.pdf"]);
  });

  it("stops the browser opening a file dropped outside the drop area while mounted, and only then (CH-35)", () => {
    const { unmount } = setup();
    expect(windowDrop()).toBe(true);
    unmount();
    expect(windowDrop()).toBe(false);
  });

  it("hides the drop overlay when the drop lands outside the zone after a missed dragleave", () => {
    const { current } = setup();
    // The browser skips the zone's dragleave when the pointer leaves it fast; only the window sees the drop.
    act(() => current().dropZone.props.onDragEnter(dragEvent().event));
    expect(current().dropZone.isDragging).toBe(true);
    act(() => void windowDrop());
    expect(current().dropZone.isDragging).toBe(false);
    // The depth went back to zero too: one enter and one leave now close it again.
    act(() => current().dropZone.props.onDragEnter(dragEvent().event));
    act(() => current().dropZone.props.onDragLeave(dragEvent().event));
    expect(current().dropZone.isDragging).toBe(false);
  });
});
