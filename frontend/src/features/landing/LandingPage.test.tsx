import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setDemoSession } from "@/demo/demoSession";
import { SUPPORT_WIDGET_SRC } from "@/lib/support";
import { server } from "@/test/server";
import { renderWithProviders, type RenderWithProvidersOptions } from "@/test/render";

const HERO_TITLE = "Goodbye, Quest.";
const LIMITS_TITLE = "What’s free, and where it stops.";

/** Opens the landing page and waits for the hero, then for the chapters, which arrive in a second chunk. */
async function openLanding(options: Omit<RenderWithProvidersOptions, "route"> & { route?: string } = {}) {
  const rendered = renderWithProviders({ route: "/", auth: "signedOut", ...options });
  await screen.findByRole("heading", { level: 1, name: HERO_TITLE });
  await screen.findByRole("heading", { level: 2, name: LIMITS_TITLE });
  return rendered;
}

const topLine = () => screen.getByRole("banner");
const footer = () => screen.getByRole("contentinfo");
const hrefOf = (element: HTMLElement) => element.getAttribute("href");

describe("the way in (LA-01, LA-02)", () => {
  it("offers a signed-out visitor Sign in, in the top line and the footer, and the action, all leading to sign-in", async () => {
    await openLanding();
    expect(hrefOf(within(topLine()).getByRole("link", { name: "Sign in" }))).toBe("/auth");
    expect(hrefOf(within(footer()).getByRole("link", { name: "Sign in" }))).toBe("/auth");
    for (const action of screen.getAllByRole("link", { name: /^Plan Winter 2027/ })) expect(hrefOf(action)).toBe("/auth");
    expect(screen.queryByRole("link", { name: "Go to app" })).not.toBeInTheDocument();
  });

  it("offers a signed-in student one Go to app in the top line, into the chat, and sends the action there too", async () => {
    await openLanding({ auth: "signedIn" });
    const links = within(topLine()).getAllByRole("link");
    expect(links.map((link) => [link.textContent, hrefOf(link)])).toEqual([
      ["", "/"],
      ["Go to app", "/app/chat"],
    ]);
    for (const action of screen.getAllByRole("link", { name: /^Plan Winter 2027/ })) expect(hrefOf(action)).toBe("/app/chat");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("holds a neutral space while the session loads, then shows Go to app without ever showing Sign in", async () => {
    renderWithProviders({ route: "/", auth: "loading" });
    await screen.findByRole("heading", { level: 1, name: HERO_TITLE });
    expect(within(topLine()).getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    expect(topLine().querySelector("[data-pending]")).toHaveAttribute("aria-hidden", "true");

    act(() => setDemoSession("signedIn"));

    expect(within(topLine()).getByRole("link", { name: "Go to app" })).toHaveAttribute("href", "/app/chat");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
  });
});

describe("links to the chapters (LA-03, LA-04, LA-05; BUG-58)", () => {
  const CHAPTERS = [
    ["One course, one row", "Features", "features"],
    ["Fixing conflict 01", "How it works", "how-it-works"],
    ["What’s free", "Limits", "limits"],
    ["Who made it", "About", "about"],
  ] as const;

  it("lists the four chapters in the hero’s index and in the footer, each pointing at a section on the page", async () => {
    const { container } = await openLanding();
    const index = screen.getByRole("navigation", { name: "On this page" });
    const footerLinks = within(screen.getByRole("navigation", { name: "Footer" }));
    for (const [indexName, footerName, id] of CHAPTERS) {
      expect(hrefOf(within(index).getByRole("link", { name: indexName }))).toBe(`#${id}`);
      expect(hrefOf(footerLinks.getByRole("link", { name: footerName }))).toBe(`#${id}`);
      expect(container.querySelector(`#${id}`)).not.toBeNull();
    }
  });

  it("points How it works at a section that explains how it works: ask, review, add to schedule", async () => {
    await openLanding();
    const how = screen.getByRole("region", { name: "Schedule AI fixes conflict 01 on your week." });
    expect(how).toHaveAttribute("id", "how-it-works");
    const steps = within(how).getAllByRole("listitem");
    expect(steps.map((step) => step.querySelector("b")?.textContent)).toEqual(["Ask", "Review", "Add to schedule"]);
    expect(steps.map((step) => step.querySelector("span")?.textContent)).toEqual(["1 of 3", "2 of 3", "3 of 3"]);
  });

  it("jumps to the chapter a link named, once the chapters have arrived, without animating the arrival", async () => {
    const scrolled: [string, unknown][] = [];
    // jsdom does not lay out, so it has no scrollIntoView of its own.
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value(this: Element, options?: unknown) {
        scrolled.push([this.id, options]);
      },
    });
    try {
      await openLanding({ route: "/#limits" });
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
    // A smooth scroll of thousands of pixels on load was abandoned partway by a busy browser.
    expect(scrolled).toEqual([["limits", { behavior: "instant", block: "start" }]]);
  });

  it("opens whole from an address whose fragment is malformed", async () => {
    await openLanding({ route: "/#%E0%A4%A" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Schedule AI fixes conflict 01 on your week." })).toBeInTheDocument();
  });
});

describe("the limits (LA-06)", () => {
  it("prints every cap from the shared limits, with 5 watchlist sections per term and the price first", async () => {
    await openLanding();
    const limits = screen.getByRole("region", { name: LIMITS_TITLE });
    const rows = [...limits.querySelectorAll("dl > div")].map((row) => [row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent]);
    expect(rows).toEqual([
      ["Price", "$0 no ads, no paid tier"],
      ["Chat messages", "15 per thread"],
      ["Schedule AI messages", "20 per conversation"],
      ["Chat threads", "30 delete old ones anytime"],
      ["Schedule AI threads", "30"],
      ["AI spending cap", "$5.00 per account, lifetime"],
      ["Watchlist", "5 sections per term"],
      ["Schedules", "Unlimited several versions per term"],
    ]);
    expect(within(limits).getByRole("link", { name: "meet@goodbyequest.com" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com");
  });
});

describe("the ways to reach Meet (LA-07, LA-08)", () => {
  it("opens GitHub and LinkedIn in a new tab without an opener, and mails Email and Feedback to meet@goodbyequest.com", async () => {
    await openLanding();
    for (const [name, href] of [
      ["GitHub", "https://github.com/Coder-Meet"],
      ["LinkedIn", "https://www.linkedin.com/in/mp518"],
    ] as const) {
      const found = screen.getAllByRole("link", { name: `${name} (opens in a new tab)` });
      expect(found).toHaveLength(2);
      for (const link of found) {
        expect(link).toHaveAttribute("href", href);
        expect(link).toHaveAttribute("target", "_blank");
        expect(link).toHaveAttribute("rel", "noopener noreferrer");
      }
    }
    const footerLinks = within(screen.getByRole("navigation", { name: "Footer" }));
    expect(footerLinks.getByRole("link", { name: "Email" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com");
    expect(footerLinks.getByRole("link", { name: "Feedback" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com?subject=Feedback");
  });

  it("links Buy me a coffee to the support page and loads the widget only once it is asked for", async () => {
    const { user } = await openLanding();
    const widget = () => document.querySelector(`script[src="${SUPPORT_WIDGET_SRC}"]`);
    const [about, ...others] = screen.getAllByRole("link", { name: /^Buy me a coffee/ });
    if (about === undefined) throw new Error("The note links to Buy me a coffee.");
    for (const link of [about, ...others]) {
      expect(link).toHaveAttribute("href", "https://buymeacoffee.com/coursematch");
      expect(link).toHaveAttribute("target", "_blank");
    }
    expect(others).toHaveLength(1);
    expect(widget()).toBeNull();

    await user.hover(about);

    expect(widget()).not.toBeNull();
  });
});

describe("the page as a whole", () => {
  it("makes no API calls and renders fully without a backend (LA-11)", async () => {
    const requests: string[] = [];
    const onRequest = ({ request }: { request: Request }) => requests.push(`${request.method} ${request.url}`);
    server.events.on("request:start", onRequest);
    try {
      await openLanding({ auth: "signedIn", scenario: "errors" });
      expect(screen.getByRole("heading", { name: "At the end of all this, you have seven numbers." })).toBeVisible();
    } finally {
      server.events.removeListener("request:start", onRequest);
    }
    expect(requests).toEqual([]);
  });

  it("makes each call to action one tab stop, and links the wordmark home (LA-10)", async () => {
    const { container } = await openLanding();
    expect(container.querySelectorAll("a a, a button, button a, button button")).toHaveLength(0);
    for (const home of screen.getAllByRole("link", { name: "GoodbyeQuest, home" })) expect(home).toHaveAttribute("href", "/");
  });

  it("ships none of the claims the fact-check struck, and the corrected ones instead (LA-12)", async () => {
    const { container } = await openLanding();
    const text = container.querySelector(".lp")?.textContent ?? "";
    for (const struck of [
      /Unlimited\. Track as many/i,
      /OAuth/,
      /10\+? hours/i,
      /hundreds of/i,
      /Most Popular/i,
      /Exclusively/i,
      /every 2 minutes/i,
      /immediately/i,
      /UW email verified/i,
      /CourseMatch/,
      /get started free/i,
      /start planning free/i,
      /seamless/i,
      /powered by/i,
      /welcome to/i,
      /something went wrong/i,
      /login wall/i,
      /community support|fund the AI costs myself|sponsored/i,
      /increase your limits|within a few hours/i,
      /conflict-free|optimi[sz]es/i,
      /in one click/i,
      /MC to QNC/,
      /!/,
    ]) {
      expect(text).not.toMatch(struck);
    }
    for (const corrected of [
      "5 sections per term",
      "Your UW email and a 6‑digit code.",
      "It’s free, with no ads and no paid tier. I pay the AI bills; donations help.",
      "Hit one? Email meet@goodbyequest.com from your UW address.",
      "Download your schedule as a .ics file and import it into Google Calendar, Apple Calendar or Outlook.",
      "The data you need to plan a term is scattered across Quest, UW Flow, RateMyProfessors and course outlines, and a general chatbot doesn’t have this term’s sections or seat counts.",
      "So I built a system that syncs UW’s course data every day, checks seats live, indexes it for semantic search, and powers an AI advisor you can give your transcript or degree audit to.",
      "Not affiliated with the University of Waterloo.",
    ]) {
      expect(text).toContain(corrected);
    }
  });
});

describe("the hero’s week", () => {
  it("prints Plan A after the swap as links into the schedule, each named in full", async () => {
    await openLanding();
    const week = screen.getByRole("group", { name: "Plan A, an example Winter 2027 week" });
    const blocks = within(week).getAllByRole("link");
    const names = [
      "CS 479 LEC 001, Mon 10:00 to 11:20, 68 of 68 seats taken, full",
      "MATH 135 LEC 001, Mon 13:30 to 14:20, 21 of 100 seats taken, open",
      "ECON 101 LEC 002, Mon 14:30 to 15:50, 147 of 250 seats taken, open",
      "MATH 135 TUT 101, Mon 16:00 to 17:20, 21 of 100 seats taken, open",
      "CS 341 LEC 001, Tue 10:00 to 11:20, 73 of 81 seats taken, nearly full",
      "CS 479 LEC 001, Wed 10:00 to 11:20, 68 of 68 seats taken, full",
      "MATH 135 LEC 001, Wed 13:30 to 14:20, 21 of 100 seats taken, open",
      "ECON 101 LEC 002, Wed 14:30 to 15:50, 147 of 250 seats taken, open",
      "CS 341 LEC 001, Thu 10:00 to 11:20, 73 of 81 seats taken, nearly full",
      "CS 341 TUT 101, Fri 10:30 to 11:20, 69 of 90 seats taken, open",
      "MATH 135 LEC 001, Fri 13:30 to 14:20, 21 of 100 seats taken, open",
      "BET 210 LEC 081, Online, no set time, 250 of 250 seats taken, full",
    ];
    expect(blocks).toHaveLength(names.length);
    blocks.forEach((block, index) => {
      expect(block).toHaveAccessibleName(names[index]);
      expect(block).toHaveAttribute("href", "/app/schedule");
    });
    expect(week).toHaveAccessibleDescription(/^The week is Plan A, a real Winter 2027 schedule, after the one swap shown below\./);
  });

  it("pays out a block’s time and class number in its card, and writes the status as a word where a seat is scarce", async () => {
    await openLanding();
    const [monday] = screen.getAllByRole("link", { name: /^CS 479 LEC 001, Mon/ });
    expect(monday?.querySelector(".lp-hblk__more")).toHaveTextContent("10:00–11:20class 6073");
    expect(monday).toHaveTextContent(/Full/);
    expect(screen.getByRole("link", { name: /^CS 341 TUT 101/ })).not.toHaveTextContent(/Open/);
  });

  it("strikes Quest. and writes the aside in the pen, with the aside’s words as its name", async () => {
    await openLanding();
    expect(await screen.findByRole("img", { name: "you still enrol there, sorry" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 }).querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("one course, one row", () => {
  it("prints CS 479's sections and folds them to two on request", async () => {
    const { user } = await openLanding();
    const table = screen.getByRole("table", { name: "CS 479 sections" });
    const rows = () => within(table).getAllByRole("row").filter((row) => row.querySelector("[role='cell']") !== null);
    expect(rows().map((row) => row.querySelector("[role='cell']")?.textContent)).toEqual(["LEC 001", "LEC 002", "LEC 003", "TST 101"]);
    expect(rows().map((row) => row.textContent?.includes("In Plan A"))).toEqual([false, false, true, false]);

    await user.click(screen.getByRole("button", { name: "Show 2" }));

    expect(rows().filter((row) => !row.hidden)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Show all 4" })).toHaveAttribute("aria-expanded", "false");
  });

  it("leads each of the row’s controls to where it works: the course page, or Plan A’s week to remove", async () => {
    await openLanding();
    const coursePage = "/app/courses/CS%20479";
    const links = within(screen.getByRole("table", { name: "CS 479 sections" })).getAllByRole("link");
    expect(links.map((link) => [link.textContent, hrefOf(link)])).toEqual([
      ["Watch", coursePage],
      ["Schedule", coursePage],
      ["Watch", coursePage],
      ["Schedule", coursePage],
      ["Watch", coursePage],
      ["Remove", "/app/schedule"],
      ["Schedule", coursePage],
    ]);
    const names = [
      "Watch CS 479 LEC 001",
      "Add CS 479 LEC 001 to a schedule",
      "Watch CS 479 LEC 002",
      "Add CS 479 LEC 002 to a schedule",
      "Watch CS 479 LEC 003",
      "Remove CS 479 LEC 003 from Plan A",
      "Add CS 479 TST 101 to a schedule",
    ];
    links.forEach((link, index) => expect(link).toHaveAccessibleName(names[index]));
  });

  it("reads the key to assistive tech as a list, every note once", async () => {
    await openLanding();
    const terms = [...document.querySelectorAll(".lp-keyed__list dt")].map((term) => term.textContent);
    expect(terms).toEqual(["The catalogue", "UW Flow ratings", "One line per course", "Every section", "When it meets", "What isn’t posted", "Seats", "Plan and watch"]);
    for (const picture of document.querySelectorAll(".lp-keyed__top, .lp-keyed__bottom")) expect(picture).toHaveAttribute("aria-hidden", "true");
  });
});

describe("how it works and the ending", () => {
  it("shows the proposal, step 2, when the week does not follow the scroll", async () => {
    await openLanding();
    const how = screen.getByRole("region", { name: "Schedule AI fixes conflict 01 on your week." });
    expect(how).toHaveAttribute("data-step", "2");
    expect(how.querySelector("[aria-live]")).toBeNull();
    expect(within(how).getByText(/^Swap/)).toHaveTextContent(
      "Swap CS 479 LEC 003 for LEC 001: Mon Wed 10:00–11:20. It is the only CS 479 lecture that misses both MATH 135 TUT 101 and ECON 101 LEC 002. It is full too (68/68), so watch it.",
    );
    expect(within(how).getByRole("img", { name: "P1", hidden: true })).toBeInTheDocument();
  });

  it("ends on the seven class numbers: five to add now, two full ones to watch", async () => {
    await openLanding();
    const addNow = screen.getByRole("list", { name: "Add now" });
    const watching = screen.getByRole("list", { name: "Watching" });
    const numbers = (list: HTMLElement) => within(list).getAllByRole("listitem").map((item) => item.querySelector(".lp-cno__number")?.textContent);
    expect(numbers(addNow)).toEqual(["5607", "5997", "3105", "5646", "6247"]);
    expect(numbers(watching)).toEqual(["6073", "4904"]);
    expect(within(watching).getAllByRole("listitem").map((item) => item.querySelector(".lp-cno__seats")?.textContent)).toEqual([
      "FullWatch it from P1",
      "FullAlert on",
    ]);
  });
});
