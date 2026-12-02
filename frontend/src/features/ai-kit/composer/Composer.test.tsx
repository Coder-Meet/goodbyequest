import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useAttachments } from "../attachments/useAttachments";
import { scheduleAiPlaceholder } from "../copy";
import { fakeFile } from "../testing/files";
import { AttachmentChip } from "./AttachmentChip";
import { charCountLevel } from "./CharCounter";
import { Composer, type ComposerProps } from "./Composer";
import { draftAfterCommit, draftAfterFailure } from "./draft";
import { DropOverlay } from "./DropOverlay";
import { LockedComposer } from "./LockedComposer";

const NOTE = "Answers can be wrong; check with UW before you enrol.";

/** The composer as a page holds it: its own draft, its own files, and a drop zone around it. */
function Harness({ onSend, withFiles = true, ...props }: Partial<Omit<ComposerProps, "onSend">> & { onSend: (text: string, files: string[]) => void; withFiles?: boolean }) {
  const [value, setValue] = useState("");
  const attachments = useAttachments({ prepare: (file) => Promise.resolve(file) });
  return (
    <div data-zone {...attachments.dropZone.props} className="relative">
      <Composer
        value={value}
        onValueChange={setValue}
        onSend={() => onSend(value, attachments.items.map((item) => item.name))}
        placeholder="Ask about courses, sections or your schedule"
        note={NOTE}
        attachments={withFiles ? attachments : undefined}
        {...props}
      />
      <DropOverlay visible={attachments.dropZone.isDragging} />
    </div>
  );
}

function setup(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const onSend = vi.fn<(text: string, files: string[]) => void>();
  const user = userEvent.setup();
  const view = render(<Harness onSend={onSend} {...props} />);
  return { ...view, user, onSend, box: screen.getByRole("textbox", { name: "Message" }) };
}

describe("Composer (CH-05 to CH-07, AI-03, AI-04)", () => {
  it("sends with Enter and with the Send button; Shift+Enter adds a line", async () => {
    const { user, onSend, box } = setup();
    await user.type(box, "First line{Shift>}{Enter}{/Shift}second");
    expect(box).toHaveValue("First line\nsecond");
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenLastCalledWith("First line\nsecond", []);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  it("leaves Enter to an input method that is composing a word (IME)", async () => {
    const { user, onSend, box } = setup();
    await user.type(box, "にほんご");
    const notPrevented = fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(notPrevented).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(onSend).toHaveBeenCalledWith("にほんご", []);
  });

  it("sends nothing without text or files, or with only spaces", async () => {
    const { user, onSend, box } = setup();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await user.type(box, "   {Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("lets a message go with only a file (CH-05)", async () => {
    const { user, onSend, container } = setup();
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("no file input");
    await user.upload(input, [fakeFile("audit.pdf", "application/pdf")]);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledWith("", ["audit.pdf"]);
  });

  it("keeps the box editable but Send off while a reply is on its way, and says why (CH-15, CH-16)", async () => {
    const { user, onSend, box } = setup({ sendOffReason: "Send is off while a reply is on its way. You can keep typing." });
    await user.type(box, "Next question{Enter}");
    expect(box).toHaveValue("Next question");
    expect(onSend).not.toHaveBeenCalled();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription("Send is off while a reply is on its way. You can keep typing.");
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("counts characters once anything is typed, with caution above 1,500 and the error colour at 2,000 (CH-06, AI-04)", async () => {
    const { user, box } = setup();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.queryByText(/ \/ 2000/)).toBeNull();
    await user.type(box, "Hello");
    expect(screen.getByText("5 / 2000")).toHaveAttribute("data-level", "plain");
    fireEvent.change(box, { target: { value: "x".repeat(1501) } });
    expect(screen.getByText("1501 / 2000")).toHaveAttribute("data-level", "caution");
    fireEvent.change(box, { target: { value: "x".repeat(2000) } });
    expect(screen.getByText("2000 / 2000", { exact: false })).toHaveAttribute("data-level", "limit");
    expect(box).toHaveAttribute("maxlength", "2000");
    expect([charCountLevel(1500), charCountLevel(1501), charCountLevel(1999), charCountLevel(2000), charCountLevel(2001)]).toEqual([
      "plain",
      "caution",
      "caution",
      "limit",
      "over",
    ]);
  });

  it("keeps Send off and says why when the box holds more than a message can, as a restored message can (AI-04)", async () => {
    const { user, box, onSend } = setup();
    fireEvent.change(box, { target: { value: "x".repeat(2003) } });
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription(/3 characters too long to send\. Shorten it to send\./);
    expect(screen.getByText("2003 / 2000", { exact: false })).toHaveAttribute("data-level", "over");
    await user.type(box, "{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "x".repeat(2000) } });
    expect(send).toBeEnabled();
  });

  it("attaches by the picker, shows a chip per file with remove, and names refused files (CH-34, CH-35)", async () => {
    const { container } = setup();
    // A file the picker's filter would hide can still arrive by drop or paste; the picker is not the check.
    const user = userEvent.setup({ applyAccept: false });
    await user.click(screen.getByRole("button", { name: "Attach" }));
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("no file input");
    expect(input).toHaveAttribute("accept", ".pdf,.png,.jpg,.jpeg,.webp,.gif");
    await user.upload(input, [fakeFile("degree-audit.pdf", "application/pdf"), fakeFile("notes.docx", "application/msword")]);
    const files = screen.getByRole("group", { name: "Attached files" });
    expect(within(files).getByText("degree-audit.pdf")).toBeInTheDocument();
    expect(within(files).getByText("PDF")).toBeInTheDocument();
    expect(within(files).getByRole("alert")).toHaveTextContent("notes.docx wasn’t attached. PDF, PNG, JPG, WEBP or GIF, up to 10MB.");
    await user.click(within(files).getByRole("button", { name: "Remove degree-audit.pdf" }));
    expect(screen.queryByRole("group", { name: "Attached files" })).toBeNull();
  });

  it("attaches a pasted screenshot (CH-34, AI-14)", () => {
    const { box } = setup();
    fireEvent.paste(box, { clipboardData: { files: [fakeFile("image.png", "image/png")], getData: () => "" } });
    expect(within(screen.getByRole("group", { name: "Attached files" })).getByText("image.png")).toBeInTheDocument();
  });

  it("shows the drop overlay while files are dragged over, and attaches what is dropped", () => {
    const { container } = setup();
    const zone = container.querySelector("[data-zone]");
    if (zone === null) throw new Error("no zone");
    const transfer = { types: ["Files"], files: [fakeFile("timetable.png", "image/png")], dropEffect: "none" };
    fireEvent.dragEnter(zone, { dataTransfer: transfer });
    expect(screen.getByText("Drop files to attach")).toBeInTheDocument();
    expect(screen.getByText("Images and PDFs supported (max 10MB)")).toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer: transfer });
    expect(screen.queryByText("Drop files to attach")).toBeNull();
    expect(screen.getByText("timetable.png")).toBeInTheDocument();
  });

  it("keeps the files of the message being sent in place, while one added since can still go", async () => {
    const user = userEvent.setup();
    function Sending() {
      const attachments = useAttachments({ prepare: (file) => Promise.resolve(file) });
      const [first] = attachments.items;
      return (
        <>
          <button type="button" onClick={() => attachments.add([fakeFile("audit.pdf", "application/pdf"), fakeFile("later.pdf", "application/pdf")])}>
            Add
          </button>
          <Composer
            value=""
            onValueChange={() => undefined}
            onSend={() => undefined}
            placeholder="Ask"
            note={NOTE}
            sendOffReason="Send is off while your files upload."
            attachments={attachments}
            uploads={first === undefined ? {} : { [first.id]: "uploading" }}
          />
        </>
      );
    }
    render(<Sending />);
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.queryByRole("button", { name: "Remove audit.pdf" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove later.pdf" }));
    expect(screen.queryByText("later.pdf")).toBeNull();
  });

  it("has no Attach where files are not taken, and marks chips that are uploading or already up", () => {
    setup({ withFiles: false });
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
    render(
      <>
        <AttachmentChip name="audit.pdf" status="uploading" onRemove={() => undefined} />
        <AttachmentChip name="photo.jpeg" status="uploaded" />
        <AttachmentChip name="sent.pdf" status="sent" onRemove={() => undefined} />
      </>,
    );
    expect(screen.getByText("Uploading")).toBeInTheDocument();
    expect(screen.getByText("Uploaded")).toBeInTheDocument();
    expect(screen.getByText("JPG")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove sent.pdf" })).toBeNull();
  });

  it("asks about the schedule by name in Schedule AI, and for a schedule while there is none (AI-03)", () => {
    expect(scheduleAiPlaceholder("Plan A")).toBe("Ask about Plan A");
    expect(scheduleAiPlaceholder(null)).toBe("Select a schedule first");
  });

  it("uses the shorter placeholder on a phone, where the long one would be cut", () => {
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(max-width: 767px)",
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }));
    try {
      const { box } = setup({ phonePlaceholder: "Ask a question" });
      expect(box).toHaveAttribute("placeholder", "Ask a question");
    } finally {
      matchMedia.mockRestore();
    }
  });

  it("names the box and puts the focus ring round the whole composer", () => {
    const { box } = setup();
    expect(box).toHaveAttribute("placeholder", "Ask about courses, sections or your schedule");
    expect(box.closest("form")?.className).toContain("has-[textarea:focus-visible]:outline-ring");
    expect(box.className).toContain("focus-visible:outline-none");
  });
});

describe("draftAfterCommit and draftAfterFailure (CH-15, AI-18, CH-23)", () => {
  it("empties the box once its message has gone, keeping anything typed after it", () => {
    expect(draftAfterCommit("Compare CS 341 and CS 350", "Compare CS 341 and CS 350")).toBe("");
    expect(draftAfterCommit("Compare CS 341 and CS 350\nand which has fewer labs?", "Compare CS 341 and CS 350")).toBe("and which has fewer labs?");
    expect(draftAfterCommit("Something else", "Compare CS 341 and CS 350")).toBe("Something else");
  });

  it("puts a failed message back ahead of what was typed while waiting, never over it", () => {
    expect(draftAfterFailure("", "Compare CS 341 and CS 350")).toBe("Compare CS 341 and CS 350");
    expect(draftAfterFailure("  ", "Compare CS 341 and CS 350")).toBe("Compare CS 341 and CS 350");
    expect(draftAfterFailure("Which has fewer labs?", "Compare CS 341 and CS 350")).toBe("Compare CS 341 and CS 350\n\nWhich has fewer labs?");
  });
});

describe("LockedComposer", () => {
  it("prints one sentence and the next step in place of the box", () => {
    render(<LockedComposer message="This thread has reached 15 messages. You can still read it." action={<button type="button">Start a new chat</button>} />);
    expect(screen.getByText("This thread has reached 15 messages. You can still read it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start a new chat" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
