import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { notify } from "@/lib/notify";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./dialog";
import { Progress } from "./progress";
import { Sheet, SheetContent, SheetTitle } from "./sheet";
import { Toaster } from "./sonner";
import { Switch } from "./switch";
import { Tabs, TabsList, TabsTrigger } from "./tabs";

describe("Dialog", () => {
  it("opens on its trigger with a 2px ink rule, and its labelled close button and Escape close it", async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger>Delete Plan A</DialogTrigger>
        <DialogContent>
          <DialogTitle>Delete Plan A?</DialogTitle>
          <DialogDescription>This can’t be undone.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    await user.click(screen.getByRole("button", { name: "Delete Plan A" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Plan A?" });
    expect(dialog).toHaveClass("border-t-2", "border-t-ink", "max-w-[440px]");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete Plan A" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("returning focus", () => {
  function OpenedFromCode() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Delete chat
        </button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Delete this chat?</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  it("puts focus back on the control that opened a dialog from code, not on the page", async () => {
    const user = userEvent.setup();
    render(<OpenedFromCode />);
    await user.click(screen.getByRole("button", { name: "Delete chat" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Delete chat" })).toHaveFocus();
  });
});

describe("Sheet", () => {
  it("comes up from the bottom by default, opened by the ink rule and capped at 86svh", () => {
    render(
      <Sheet open>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Filters</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.getByRole("dialog", { name: "Filters" })).toHaveClass("bottom-0", "border-t-ink", "max-h-[86svh]");
  });
});

describe("Switch", () => {
  it("is written as Off and On and keeps the switch role and state", async () => {
    const user = userEvent.setup();
    render(<Switch aria-label="Email alerts" />);
    const control = screen.getByRole("switch", { name: "Email alerts" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control).toHaveTextContent("OffOn");
    await user.click(control);
    expect(control).toHaveAttribute("aria-checked", "true");
  });
});

describe("Progress", () => {
  it("announces its value and fills in its tone", () => {
    render(<Progress aria-label="AI budget used" value={88} tone="nearlyFull" />);
    const bar = screen.getByRole("progressbar", { name: "AI budget used" });
    expect(bar).toHaveAttribute("aria-valuenow", "88");
    expect(bar.firstElementChild).toHaveClass("bg-warning-mark");
    expect(bar.firstElementChild).toHaveStyle({ transform: "scaleX(0.88)" });
  });
});

describe("Tabs", () => {
  it("draws the ink rule under the chosen tab and moves it when another is chosen", async () => {
    const offsets: Record<string, number> = { sections: 0, reviews: 96, professors: 190 };
    const original = Object.getOwnPropertyDescriptors(HTMLElement.prototype);
    Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
      configurable: true,
      get(this: HTMLElement) {
        return offsets[this.dataset.value ?? ""] ?? 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 72 });
    try {
      const user = userEvent.setup();
      render(
        <Tabs defaultValue="sections">
          <TabsList aria-label="Course">
            {Object.keys(offsets).map((value) => (
              <TabsTrigger key={value} value={value} data-value={value}>
                {value}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>,
      );
      const indicator = () => document.querySelector<HTMLElement>("[data-tab-indicator]");
      expect(indicator()).toHaveStyle({ width: "72px", transform: "translateX(0px)" });
      await user.click(screen.getByRole("tab", { name: "reviews" }));
      expect(indicator()).toHaveStyle({ transform: "translateX(96px)" });
    } finally {
      for (const key of ["offsetLeft", "offsetWidth"] as const) {
        const descriptor = original[key];
        if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
      }
    }
  });

  it("hands its list to a forwarded ref once, not again on every render", () => {
    const forwarded = vi.fn();
    const tabs = (label: string) => (
      <Tabs defaultValue="sections">
        <TabsList ref={forwarded} aria-label={label}>
          <TabsTrigger value="sections">sections</TabsTrigger>
        </TabsList>
      </Tabs>
    );
    const { rerender } = render(tabs("Course"));
    rerender(tabs("Course page"));
    expect(screen.getByRole("tablist", { name: "Course page" })).toBeInTheDocument();
    expect(forwarded).toHaveBeenCalledTimes(1);
    expect(forwarded).toHaveBeenCalledWith(screen.getByRole("tablist"));
  });
});

describe("Toaster (G-18, BUG-74)", () => {
  it("stacks toasts at the top centre, drawn from the app’s tokens, whatever the system theme", async () => {
    render(<Toaster />);
    act(() => notify.success("Added CS 341 LEC 003 to Plan A"));
    const toast = (await screen.findByText("CS 341 LEC 003")).closest("[data-sonner-toast]");
    expect(toast).toHaveClass("bg-ink", "text-ink-foreground");
    // Sonner's own look would outrank the token classes (its `[data-styled=true]` rules carry more
    // attributes), and it follows its theme prop rather than the app's tokens.
    expect(toast).toHaveAttribute("data-styled", "false");
    const stack = toast?.closest("[data-sonner-toaster]");
    expect(stack).toHaveAttribute("data-y-position", "top");
    expect(stack).toHaveAttribute("data-x-position", "center");
  });

  it("leaves a sentence naming a long schedule the room to wrap, and caps a long action, ending its label in an ellipsis (rehearsal rerun, 2026-12-01)", async () => {
    const name = "Winter2027backupplanmostlyonlinewithno830startsxxxxxxxxxxxxx";
    render(<Toaster />);
    act(() => notify.success(`Applied 1 change to ${name}`, { action: { label: `Open ${name}`, onClick: () => undefined } }));
    const sentence = await screen.findByText(`Applied 1 change to ${name}`);
    // The sentence breaks a long word where it must, in a part that takes the room the action leaves.
    expect(sentence).toHaveAttribute("data-title");
    expect(sentence).toHaveClass("[overflow-wrap:anywhere]");
    expect(sentence.closest("[data-content]")).toHaveClass("min-w-0", "flex-1");
    // The action may shrink, to two fifths of the toast at most; its whole label is still its name.
    const action = screen.getByRole("button", { name: `Open ${name}` });
    expect(action).toHaveClass("min-w-0", "max-w-[40%]");
    expect(action).not.toHaveClass("shrink-0");
    expect(within(action).getByText(`Open ${name}`)).toHaveClass("block", "truncate");
  });

  it("keeps the status mark and the action of a toast whose sentence holds a code, the sentence in one line of text", async () => {
    const undo = vi.fn();
    render(<Toaster />);
    act(() => notify.success("Removed CS 341 LEC 003 from Plan A.", { action: { label: "Undo", onClick: undo } }));
    const toast = (await screen.findByText("CS 341 LEC 003")).closest("[data-sonner-toast]");
    if (!(toast instanceof HTMLElement)) throw new Error("No toast was drawn.");
    expect(toast.querySelector("[data-icon]")).not.toBeNull();
    expect(toast.querySelector("[data-title]")).toHaveTextContent("Removed CS 341 LEC 003 from Plan A.");
    // A click, not userEvent's pointer sequence: Sonner captures the pointer, which jsdom cannot.
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    // The action closes the toast; Sonner removes it on a timer of its own, which must not outlive the test.
    await waitFor(() => expect(toast).not.toBeInTheDocument());
  });
});
