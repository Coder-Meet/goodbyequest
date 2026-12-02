import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/errors";
import { connectToaster, notify } from "./notify";

const disconnects: (() => void)[] = [];

function connect(): void {
  disconnects.push(connectToaster(toast));
}

beforeEach(() => {
  for (const level of ["success", "info", "warning", "error"] as const) {
    vi.spyOn(toast, level).mockReturnValue(1);
  }
});

afterEach(() => {
  for (const disconnect of disconnects.splice(0)) disconnect();
});

/** Renders the message the last call of `level` received, which must be a function (a sentence with codes). */
function renderLastMessage(level: "success" | "info"): HTMLElement {
  const message = vi.mocked(toast[level]).mock.calls.at(-1)?.[0];
  if (typeof message !== "function") throw new Error("expected the sentence as a function");
  return render(createElement("p", null, message())).container;
}

describe("notify", () => {
  describe("with the toaster listening", () => {
    beforeEach(connect);

    it("passes each level to the matching toast, as plain text when there is no code in it", () => {
      notify.success("Saved");
      notify.info("Heads up");
      notify.warning("Careful");
      expect(toast.success).toHaveBeenCalledWith("Saved", {});
      expect(toast.info).toHaveBeenCalledWith("Heads up", {});
      expect(toast.warning).toHaveBeenCalledWith("Careful", {});
    });

    it("sets the codes in a sentence in mono", () => {
      notify.success("Added CS 341 LEC 003 to Plan A");
      expect(renderLastMessage("success")).toHaveTextContent("Added CS 341 LEC 003 to Plan A");
      expect(screen.getByText("CS 341 LEC 003")).toHaveClass("cx");
    });

    it("sets the other codes it is told about in mono too: a class number, a time", () => {
      notify.info("Add class 4904 on Quest.", { codes: ["4904"] });
      expect(renderLastMessage("info")).toHaveTextContent("Add class 4904 on Quest.");
      expect(screen.getByText("4904")).toHaveClass("cx");
    });

    it("names a toast so a later one with the same id replaces it, and takes it away by that id", () => {
      const dismiss = vi.spyOn(toast, "dismiss").mockReturnValue("row-1");
      notify.error("Couldn’t turn the alert on.", { id: "row-1" });
      expect(toast.error).toHaveBeenCalledWith("Couldn’t turn the alert on.", expect.objectContaining({ id: "row-1", closeButton: true }));
      notify.success("Alert on.", { id: "row-1" });
      expect(toast.success).toHaveBeenCalledWith("Alert on.", { id: "row-1" });
      notify.dismiss("row-1");
      expect(dismiss).toHaveBeenCalledWith("row-1");
    });

    it("offers at most one action, its label in a span that ends in an ellipsis when the toast is short of room", () => {
      const onClick = vi.fn();
      notify.success("Applied 2 changes to Plan A", { action: { label: "Open schedule", onClick } });
      const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1];
      const action = options?.action;
      if (action === null || typeof action !== "object" || !("onClick" in action)) throw new Error("expected an action");
      expect(action.onClick).toBe(onClick);
      // The whole label is the span's text (so the button's name) and its tooltip; only the drawing is cut.
      render(createElement("button", null, action.label));
      const label = screen.getByText("Open schedule");
      expect(label.tagName).toBe("SPAN");
      expect(label).toHaveClass("block", "truncate");
      expect(label).toHaveAttribute("title", "Open schedule");
      expect(screen.getByRole("button", { name: "Open schedule" })).toBeInTheDocument();
    });

    it("keeps a toast for as long as it is told, but an error until it is dismissed whatever it is told", () => {
      notify.warning("CS 341: Missing required TST section. Please add it to your schedule.", { duration: 8000 });
      expect(toast.warning).toHaveBeenCalledWith(expect.anything(), { duration: 8000 });
      notify.error("Couldn’t add it.", { duration: 8000 });
      expect(toast.error).toHaveBeenCalledWith("Couldn’t add it.", { duration: Number.POSITIVE_INFINITY, closeButton: true });
    });

    it("keeps an error on screen until it is dismissed", () => {
      notify.error("Couldn’t turn the alert on. Nothing changed.");
      expect(toast.error).toHaveBeenCalledWith("Couldn’t turn the alert on. Nothing changed.", {
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
      });
    });

    it("turns an ApiError into its user message", () => {
      notify.error(new ApiError({ kind: "timeout" }));
      expect(toast.error).toHaveBeenCalledWith("Request timed out. Please try again.", expect.anything());
    });

    it.each([new Error("TypeError: Failed to fetch"), { detail: "boom" }, null])(
      "never shows a thrown value as it is (%j)",
      (thrown) => {
        notify.error(thrown);
        expect(toast.error).toHaveBeenCalledWith("Something went wrong. Please try again.", expect.anything());
      },
    );
  });

  describe("before the toaster listens", () => {
    it("holds each toast, then shows them all, in order, once the toaster connects", () => {
      notify.info("First");
      notify.error(new ApiError({ kind: "timeout" }));
      expect(toast.info).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();

      connect();

      expect(toast.info).toHaveBeenCalledExactlyOnceWith("First", {});
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("Request timed out. Please try again.", {
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
      });
      expect(vi.mocked(toast.info).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(toast.error).mock.invocationCallOrder[0] ?? 0,
      );
    });

    it("shows a held toast once only, however often a toaster connects", () => {
      notify.success("Saved");
      connect();
      connect();
      expect(toast.success).toHaveBeenCalledOnce();
    });

    it("holds toasts again once the toaster has disconnected", () => {
      connect();
      for (const disconnect of disconnects.splice(0)) disconnect();

      notify.warning("Careful");
      expect(toast.warning).not.toHaveBeenCalled();

      connect();
      expect(toast.warning).toHaveBeenCalledExactlyOnceWith("Careful", {});
    });

    it("keeps the newer toaster when an older one disconnects late", () => {
      const disconnectOlder = connectToaster(toast);
      connect();
      disconnectOlder();

      notify.info("Still shown");
      expect(toast.info).toHaveBeenCalledExactlyOnceWith("Still shown", {});
    });
  });
});
