import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandLockup, BrandMark, Wordmark } from "./BrandLockup";
import { AddIcon, SearchIcon } from "./icons";
import { KeyValueList, KeyValueRow } from "./KeyValueList";
import { ContactLinks, ExternalLink } from "./Links";
import { PageHeader } from "./PageHeader";
import { PhoneHeader, railItemClassName, RailItemContent, tabBarItemClassName } from "./Rail";
import { RowCode, RuledCell, RuledHead, RuledHeadCell, RuledRow, RuledTable } from "./RuledTable";
import { SupportButton } from "./SupportButton";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("icons", () => {
  it("are hidden from assistive tech unless given a label, and drawn in currentColor", () => {
    const { container } = render(
      <>
        <SearchIcon />
        <AddIcon label="Add a section" size={16} />
      </>,
    );
    expect(container.querySelector("[data-icon=search]")).toHaveAttribute("aria-hidden", "true");
    const add = screen.getByRole("img", { name: "Add a section" });
    expect(add).toHaveAttribute("width", "16");
    expect(add).toHaveAttribute("fill", "currentColor");
  });
});

describe("brand", () => {
  it("names the product once: the wordmark is the image, the mark beside it is decoration", () => {
    render(<BrandLockup />);
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img", { name: "GoodbyeQuest" })).toBeInTheDocument();
  });

  it("keeps the wordmark’s proportions at any height, and names a mark that stands alone", () => {
    render(
      <>
        <Wordmark height={18} />
        <BrandMark size={64} label="GoodbyeQuest" />
      </>,
    );
    const [wordmark] = screen.getAllByRole("img", { name: "GoodbyeQuest" });
    expect(wordmark?.style.height).toBe("18px");
    expect(Number.parseFloat(wordmark?.style.width ?? "0")).toBeCloseTo(18 * (5788 / 859), 1);
  });
});

describe("PageHeader", () => {
  it("makes the title the page’s heading, with its aside and actions", () => {
    render(<PageHeader title="Courses" aside={<span>Winter 2027</span>} actions={<button type="button">Refresh seats</button>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Courses" })).toHaveClass("font-display");
    expect(screen.getByText("Winter 2027")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh seats" })).toBeInTheDocument();
  });

  it("can be a second-level heading, for a specimen inside a page that has its own h1", () => {
    render(<PageHeader title="Courses" headingLevel={2} />);
    expect(screen.getByRole("heading", { level: 2, name: "Courses" })).toHaveClass("font-display");
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });
});

describe("RuledTable", () => {
  it("is a table of rows and cells under a 2px ink rule, with the selected row tinted", () => {
    render(
      <RuledTable label="Courses" columns="96px 1fr">
        <RuledHead>
          <RuledHeadCell>Code</RuledHeadCell>
          <RuledHeadCell>Course</RuledHeadCell>
        </RuledHead>
        <RuledRow interactive selected>
          <RuledCell>
            <RowCode>CS 341</RowCode>
          </RuledCell>
          <RuledCell>Algorithms</RuledCell>
        </RuledRow>
      </RuledTable>,
    );
    const table = screen.getByRole("table", { name: "Courses" });
    expect(table).toHaveClass("border-t-2", "border-t-ink");
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    const [, row] = screen.getAllByRole("row");
    expect(row).toHaveAttribute("data-selected", "true");
    expect(row).toHaveClass("bg-primary-tint");
    expect(row).toHaveStyle({ gridTemplateColumns: "96px 1fr" });
    expect(screen.getByRole("cell", { name: "Algorithms" })).toBeInTheDocument();
  });
});

describe("KeyValueRow", () => {
  it("is a key and its value in a description list, with an action at the end", () => {
    render(
      <KeyValueList>
        <KeyValueRow label="Tour" note="Six short cards" action={<button type="button">Replay tour</button>}>
          Skip any time.
        </KeyValueRow>
      </KeyValueList>,
    );
    expect(screen.getByRole("term")).toHaveTextContent("TourSix short cards");
    expect(screen.getAllByRole("definition")[0]).toHaveTextContent("Skip any time.");
  });
});

describe("navigation pieces", () => {
  it("mark the current destination from aria-current, which the router’s links set", () => {
    render(
      <a href="/app/chat" aria-current="page" className={railItemClassName}>
        <RailItemContent icon={<AddIcon />} label="AI Chat" count="3" />
      </a>,
    );
    const link = screen.getByRole("link", { name: "AI Chat , 3" });
    expect(link.className).toContain("aria-[current=page]:text-foreground");
    expect(link.className).toContain("aria-[current=page]:before:bg-primary");
    expect(tabBarItemClassName).toContain("aria-[current=page]:before:bg-primary");
  });

  it("keep the phone header’s 16px margin after the term unless an account button takes the corner", () => {
    const { unmount } = render(<PhoneHeader title="Courses" term="Winter 2027" />);
    expect(screen.getByRole("banner")).toHaveClass("pr-4");
    unmount();
    render(<PhoneHeader title="Courses" term="Winter 2027" account={<button type="button">Account</button>} />);
    expect(screen.getByRole("banner")).toHaveClass("pr-1");
    expect(screen.getByRole("banner")).not.toHaveClass("pr-4");
  });
});

describe("links", () => {
  it("open outside links in a new tab, without an opener, and say so", () => {
    render(<ExternalLink href="https://uwflow.com/course/cs341">UW Flow</ExternalLink>);
    const link = screen.getByRole("link", { name: "UW Flow (opens in a new tab)" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("encode the mail subject (ST-14)", () => {
    render(<ContactLinks subject="Limit & budget?" />);
    expect(screen.getByRole("link", { name: "meet@goodbyequest.com" })).toHaveAttribute(
      "href",
      "mailto:meet@goodbyequest.com?subject=Limit%20%26%20budget%3F",
    );
  });
});

describe("SupportButton (LA-08, ST-14)", () => {
  /** The widget's hidden button, as the widget draws it once loaded. */
  function drawWidgetButton(onOpen: () => void = () => undefined) {
    const widgetButton = document.createElement("div");
    widgetButton.id = "bmc-wbtn";
    widgetButton.addEventListener("click", onOpen);
    document.body.append(widgetButton);
  }

  it("is a real link to the support page that says it opens a new tab, so it works even if the widget never loads", () => {
    render(<SupportButton />);
    const link = screen.getByRole("link", { name: "buying me a coffee (opens in a new tab)" });
    expect(link).toHaveAttribute("href", "https://buymeacoffee.com/coursematch");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("leaves a plain click to the browser while the widget is not ready, so the page opens in a new tab", () => {
    expect(document.getElementById("bmc-wbtn")).toBeNull();
    render(<SupportButton />);
    const link = screen.getByRole("link", { name: "buying me a coffee (opens in a new tab)" });
    // fireEvent returns false when a handler called preventDefault: the browser would then open nothing.
    expect(fireEvent.click(link, { button: 0 })).toBe(true);
  });

  /** A fresh copy each time: the widget loads once per page view, so a load must not leak between tests. */
  async function freshSupportButton() {
    vi.resetModules();
    return (await import("./SupportButton")).SupportButton;
  }
  const widgetScript = () => document.querySelector("script[data-name='BMC-Widget']");
  const supportLink = () => screen.getByRole("link", { name: /^buying me a coffee/ });

  it("starts loading the widget when pointed at, not before", async () => {
    const FreshSupportButton = await freshSupportButton();
    render(<FreshSupportButton />);
    expect(widgetScript()).toBeNull();
    await userEvent.hover(supportLink());
    expect(widgetScript()).not.toBeNull();
  });

  it("starts loading the widget when reached with the keyboard, not before", async () => {
    const FreshSupportButton = await freshSupportButton();
    render(<FreshSupportButton />);
    expect(widgetScript()).toBeNull();
    await userEvent.tab();
    expect(supportLink()).toHaveFocus();
    expect(widgetScript()).not.toBeNull();
  });

  it("stops saying it opens a new tab once the widget has loaded, since a click then opens the panel", async () => {
    const FreshSupportButton = await freshSupportButton();
    render(<FreshSupportButton />);
    await userEvent.hover(supportLink());
    const script = widgetScript();
    if (script === null) throw new Error("Expected the widget script after pointing at the link.");
    drawWidgetButton();
    await act(async () => {
      script.dispatchEvent(new Event("load"));
      await Promise.resolve();
    });
    expect(await screen.findByRole("link", { name: "buying me a coffee" })).toBeInTheDocument();
  });

  it("opens the widget’s panel in place of the page once the widget is ready", () => {
    const panel = vi.fn();
    drawWidgetButton(panel);
    render(<SupportButton />);
    const followed = fireEvent.click(screen.getByRole("link", { name: "buying me a coffee" }));
    expect(panel).toHaveBeenCalledTimes(1);
    expect(followed).toBe(false);
  });

  it.each([["metaKey"], ["ctrlKey"], ["shiftKey"]] as const)("leaves a click with %s to the browser, which opens the page", (modifier) => {
    const panel = vi.fn();
    drawWidgetButton(panel);
    render(<SupportButton />);
    const followed = fireEvent.click(screen.getByRole("link", { name: "buying me a coffee" }), { [modifier]: true });
    expect(panel).not.toHaveBeenCalled();
    expect(followed).toBe(true);
  });
});
