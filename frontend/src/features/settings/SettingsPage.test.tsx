import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import packageJson from "../../../package.json";
import { queryKeys } from "@/api";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";
import { deferred } from "./testing/renderInSession";

/** The fixture's answer from GET /api/chat/usage (`fixtures/authed/chat-usage.json`). */
const USAGE = {
  total_spend_usd: 0.0018,
  spend_limit_usd: 5,
  spend_remaining_usd: 4.9982,
  total_input_tokens: 58_214,
  total_output_tokens: 3_902,
  total_queries: 8,
  chat_threads_used: 3,
  chat_threads_limit: 30,
  schedule_threads_used: 1,
  schedule_threads_limit: 30,
  messages_per_thread_limit: 15,
  messages_per_schedule_limit: 20,
  chat_messages_used: 7,
  chat_messages_limit: 150,
  schedule_messages_used: 1,
  schedule_messages_limit: 250,
};

const SWITCHED = "Switched to Spring 2027. Course data will now show sections for this term.";

function answerUsage(body: typeof USAGE) {
  server.use(http.get("*/api/chat/usage", () => HttpResponse.json(body)));
}

async function openSettings(options: Parameters<typeof renderWithProviders>[0] = {}) {
  const page = renderWithProviders({ route: "/app/settings", ...options });
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  return page;
}

/** A group of the page. The shell's rail has a "Theme" region of its own, so look inside the page. */
const group = (name: string) => within(screen.getByRole("main")).getByRole("region", { name });

/** The row a key heads: its key, value and action. */
function row(scope: HTMLElement, key: string): HTMLElement {
  const term = within(scope).getByText(key, { selector: "dt" });
  if (term.parentElement === null) throw new Error(`The key "${key}" is not in a row.`);
  return term.parentElement;
}

const termRadios = () => within(screen.getByRole("radiogroup", { name: "Academic term" })).getAllByRole("radio");
const termRadio = (label: string) =>
  within(screen.getByRole("radiogroup", { name: "Academic term" })).getByRole("radio", { name: new RegExp(`^${label}`) });

/** How full a row's meter is drawn, and in which tone. */
function meterOf(scope: HTMLElement): { tone: string | null; width: string } {
  const fill = scope.querySelector<HTMLElement>("[data-fill]");
  if (fill === null) throw new Error("The row has no meter.");
  return { tone: fill.getAttribute("data-fill"), width: fill.style.width };
}

/** Every request the app sends while the test runs, as "GET /api/terms". */
function recordRequests(): string[] {
  const requests: string[] = [];
  const record = ({ request }: { request: Request }) => {
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
  };
  server.events.on("request:start", record);
  onTestFinished(() => {
    server.events.removeListener("request:start", record);
  });
  return requests;
}

describe("Settings: account (ST-01)", () => {
  it("shows the name beside the user icon, and the address once", async () => {
    await openSettings();
    const account = group("Account");
    expect(row(account, "Name")).toHaveTextContent("Demo Student");
    expect(within(row(account, "Name")).getByText("Demo Student").parentElement?.querySelector('svg[data-icon="user"]')).not.toBeNull();
    expect(within(account).getAllByText("demo.student@uwaterloo.ca")).toHaveLength(1);
    expect(row(account, "Sign-in")).toHaveTextContent("Your UW email and a 6-digit code. There is no password to change.");
  });
});

describe("Settings: academic term (ST-03 to ST-05)", () => {
  it("lists the open terms by label, marks the default, and says which one is viewed (ST-03)", async () => {
    await openSettings();
    expect(termRadios().map((radio) => radio.textContent)).toEqual([
      "Winter 2027DefaultCurrently viewing",
      "Spring 2027",
    ]);
    expect(termRadio("Winter 2027")).toHaveAttribute("aria-checked", "true");
    expect(termRadio("Spring 2027")).toHaveAttribute("aria-checked", "false");
    expect(group("Academic term")).toHaveTextContent("Which term’s sections, schedules and seat counts you see.");
    expect(group("Academic term")).toHaveTextContent("Each term keeps its own schedules and its own 5 watchlist slots.");
    expect(group("Academic term")).not.toHaveTextContent(/1271|1275/);
  });

  it("says when only one term is posted", async () => {
    await openSettings({ scenario: "sparse" });
    expect(termRadios()).toHaveLength(1);
    expect(group("Academic term")).toHaveTextContent(
      "Winter 2027 is the only term posted right now; others appear here when they are added. Each term keeps its own schedules and its own 5 watchlist slots.",
    );
  });

  it("uses the term list the app loaded at start, without asking for it again (ST-05)", async () => {
    const requests = recordRequests();
    await openSettings();
    await within(group("AI usage")).findByText("Chat threads");
    expect(requests.filter((request) => request === "GET /api/terms")).toHaveLength(1);
  });

  it("holds every row while the server saves the choice, then the whole app follows, with a toast (ST-04)", async () => {
    const hold = deferred();
    const requests = recordRequests();
    // Returning nothing hands the request on to the demo backend, once the test lets it go.
    server.use(http.post("*/api/terms/select", async () => hold.promise));
    const { user, backend } = await openSettings();

    await user.click(termRadio("Spring 2027"));
    expect(await screen.findByText("Switching to Spring 2027…")).toBeInTheDocument();
    for (const radio of termRadios()) expect(radio).toHaveAttribute("aria-disabled", "true");
    expect(termRadio("Winter 2027")).toHaveAttribute("aria-checked", "true");
    // Neither a click nor the arrow keys start a second switch, or move the focus, meanwhile.
    await user.keyboard("{Home}");
    expect(termRadio("Spring 2027")).toHaveFocus();
    await user.click(termRadio("Winter 2027"));
    await user.click(termRadio("Spring 2027"));
    expect(requests.filter((request) => request === "POST /api/terms/select")).toHaveLength(1);

    hold.resolve();
    expect(await screen.findByText(SWITCHED)).toBeInTheDocument();
    await waitFor(() => expect(termRadio("Spring 2027")).toHaveAttribute("aria-checked", "true"));
    expect(termRadio("Spring 2027")).toHaveTextContent("Currently viewing");
    expect(termRadio("Winter 2027")).toHaveAttribute("aria-checked", "false");
    expect(termRadio("Spring 2027")).not.toHaveAttribute("aria-disabled");
    expect(backend.db().account.user.selectedTerm).toBe("1275");
    expect(window.localStorage.getItem("gq:demo-user:term")).toContain('"code":"1275"');
  });

  it.each([
    { how: "a click", press: (user: UserEvent) => user.click(termRadio("Winter 2027")) },
    { how: "Space", press: (user: UserEvent) => user.keyboard(" ") },
    { how: "Enter", press: (user: UserEvent) => user.keyboard("{Enter}") },
  ])("does nothing when the term already viewed is pressed with $how (ST-04)", async ({ press }) => {
    const requests = recordRequests();
    const { user, backend } = await openSettings();
    termRadio("Winter 2027").focus();

    await press(user);
    // A switch would hold every row at once; none is held, and the choice and the focus stay put.
    for (const radio of termRadios()) expect(radio).not.toHaveAttribute("aria-disabled");
    expect(termRadio("Winter 2027")).toHaveAttribute("aria-checked", "true");
    expect(termRadio("Winter 2027")).toHaveFocus();

    // A real switch afterwards is the only request sent and the only toast shown.
    await user.click(termRadio("Spring 2027"));
    expect(await screen.findByText(SWITCHED)).toBeInTheDocument();
    expect(requests.filter((request) => request === "POST /api/terms/select")).toHaveLength(1);
    expect(screen.queryByText(/^Switched to Winter 2027/)).not.toBeInTheDocument();
    expect(backend.db().account.user.selectedTerm).toBe("1275");
  });

  it("stays on the old term and says so when the server refuses the switch (ST-04)", async () => {
    server.use(http.post("*/api/terms/select", () => new HttpResponse("Internal Server Error", { status: 500 })));
    const { user, backend } = await openSettings();

    await user.click(termRadio("Spring 2027"));
    expect(await screen.findByText("Failed to update term. Something went wrong on our side. Please try again.")).toBeInTheDocument();
    expect(termRadio("Winter 2027")).toHaveAttribute("aria-checked", "true");
    expect(termRadio("Spring 2027")).toHaveAttribute("aria-checked", "false");
    expect(termRadio("Spring 2027")).not.toHaveAttribute("aria-disabled");
    expect(backend.db().account.user.selectedTerm).toBe("1271");
    expect(screen.queryByText(SWITCHED)).not.toBeInTheDocument();
  });

  it("chooses with the arrow keys, as a radio group does (G-21)", async () => {
    const { user } = await openSettings();
    termRadio("Winter 2027").focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByText(SWITCHED)).toBeInTheDocument();
    await waitFor(() => expect(termRadio("Spring 2027")).toHaveAttribute("aria-checked", "true"));
    expect(termRadio("Spring 2027")).toHaveAttribute("tabindex", "0");
    expect(termRadio("Winter 2027")).toHaveAttribute("tabindex", "-1");
  });
});

describe("Settings: AI usage (ST-06 to ST-12)", () => {
  it("says it is loading until the usage arrives (ST-06)", async () => {
    const hold = deferred();
    server.use(http.get("*/api/chat/usage", async () => hold.promise));
    await openSettings();
    expect(within(group("AI usage")).getByRole("status")).toHaveTextContent("Loading usage data…");
    expect(group("AI usage")).not.toHaveTextContent("$");
    hold.resolve();
    expect(await within(group("AI usage")).findByText("Chat threads")).toBeInTheDocument();
    expect(within(group("AI usage")).queryByText("Loading usage data…")).not.toBeInTheDocument();
  });

  it("prints the budget, the threads out of 30, plain message counts, tokens, queries and the server’s limits (ST-06, ST-09 to ST-11, BUG-69)", async () => {
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "AI budget")).toHaveTextContent("AI budget$5.00 per account, lifetime$0.00 of $5.00Less than a cent so far.");
    expect(row(usage, "Chat threads")).toHaveTextContent("3 / 30");
    expect(row(usage, "Schedule AI threads")).toHaveTextContent("1 / 30");
    expect(row(usage, "Chat messages")).toHaveTextContent(/^Chat messages7$/);
    expect(row(usage, "Schedule AI messages")).toHaveTextContent(/^Schedule AI messages1$/);
    expect(row(usage, "Tokens")).toHaveTextContent("58,214 in · 3,902 out · 8 queries");
    expect(usage).toHaveTextContent(
      "15 messages per chat thread · 20 per Schedule AI conversation. Delete old threads anytime. Hit a limit? Email meet@goodbyequest.com from your UW address.",
    );
    expect(within(usage).getByRole("link", { name: "meet@goodbyequest.com" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com");
    // Display-only limits and made-up rates are gone (ST-09, claim S3, S4).
    expect(usage).not.toHaveTextContent(/150|250|remaining|approaching/i);
  });

  it("prints the server’s own limits, not the ones the app was built with (ST-11)", async () => {
    answerUsage({ ...USAGE, chat_threads_limit: 40, messages_per_thread_limit: 12, messages_per_schedule_limit: 25, spend_limit_usd: 10, spend_remaining_usd: 9.9982 });
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "Chat threads")).toHaveTextContent("3 / 40");
    expect(row(usage, "AI budget")).toHaveTextContent("$10.00 per account, lifetime$0.00 of $10.00");
    expect(usage).toHaveTextContent("12 messages per chat thread · 25 per Schedule AI conversation.");
  });

  it("groups thousands and names one query in the singular (BUG-69)", async () => {
    answerUsage({ ...USAGE, total_input_tokens: 1_234_567, total_queries: 1, chat_messages_used: 2_500 });
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "Tokens")).toHaveTextContent("1,234,567 in · 3,902 out · 1 query");
    expect(row(usage, "Chat messages")).toHaveTextContent("2,500");
  });

  it("says nothing was spent, rather than less than a cent, for a new account", async () => {
    await openSettings({ scenario: "empty" });
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "AI budget")).toHaveTextContent("$0.00 of $5.00Nothing spent yet.");
    expect(row(usage, "Chat threads")).toHaveTextContent("0 / 30");
    expect(row(usage, "Tokens")).toHaveTextContent("0 in · 0 out · 0 queries");
  });

  it.each([
    { spend: 2.5, word: null },
    { spend: 3.12, word: "Over half used" },
    { spend: 4.0, word: "Over half used" },
  ])("keeps a spend of $spend dollars plain, with no notice and no colour (ST-07)", async ({ spend, word }) => {
    answerUsage({ ...USAGE, total_spend_usd: spend, spend_remaining_usd: 5 - spend });
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    const budget = row(usage, "AI budget");
    if (word === null) expect(budget).not.toHaveTextContent(/used|Limit/);
    else expect(budget).toHaveTextContent(word);
    // The value, and the status cell only when there is a word to put in it.
    expect(budget.querySelectorAll("dd")).toHaveLength(word === null ? 1 : 2);
    expect(within(usage).queryByRole("link", { name: "Contact us" })).not.toBeInTheDocument();
    expect(meterOf(budget)).toEqual({ tone: "ink", width: `${(spend / 5) * 100}%` });
  });

  it("warns above 80% with what is left, what keeps working and who to ask (ST-07)", async () => {
    answerUsage({ ...USAGE, total_spend_usd: 4.41, spend_remaining_usd: 0.59 });
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "AI budget")).toHaveTextContent("$4.41 of $5.00Nearly used up");
    expect(row(usage, "About the budget")).toHaveTextContent(
      "$0.59 left of your $5.00. When it runs out, AI Chat and Schedule AI stop answering. Courses, schedules and the watchlist keep working.",
    );
    expect(within(usage).getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      "mailto:meet@goodbyequest.com?subject=Usage%20Limit%20Increase",
    );
    expect(meterOf(row(usage, "AI budget")).tone).toBe("caution");
  });

  it.each([
    { case: "at the limit", spend: 5, limit: 5 },
    { case: "over the limit", spend: 6.2, limit: 5 },
  ])("says the limit is reached, never 'approaching', $case (ST-08, BUG-50)", async ({ spend, limit }) => {
    answerUsage({ ...USAGE, total_spend_usd: spend, spend_limit_usd: limit, spend_remaining_usd: 0 });
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "AI budget")).toHaveTextContent("Limit reached");
    expect(row(usage, "About the budget")).toHaveTextContent(
      "You’ve reached the AI usage limit. AI Chat and Schedule AI can’t answer on this account any more. Courses, schedules and the watchlist don’t use the budget and keep working.",
    );
    expect(usage).not.toHaveTextContent(/approaching|Nearly used up/i);
    expect(within(usage).getByRole("link", { name: "Contact us" })).toBeInTheDocument();
    expect(meterOf(row(usage, "AI budget"))).toEqual({ tone: "reached", width: "100%" });
  });

  it("draws a limit of 0 as reached, with a full bar and no broken numbers (ST-08, BUG-50)", async () => {
    answerUsage({ ...USAGE, total_spend_usd: 0, spend_limit_usd: 0, spend_remaining_usd: 0, chat_threads_limit: 0 });
    await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    expect(row(usage, "AI budget")).toHaveTextContent("$0.00 of $0.00Limit reached");
    expect(usage).not.toHaveTextContent(/NaN|Infinity/);
    expect(meterOf(row(usage, "AI budget"))).toEqual({ tone: "reached", width: "100%" });
    expect(meterOf(row(usage, "Chat threads")).width).toBe("100%");
  });

  it.each([
    { case: "a server error", answer: () => new HttpResponse("Internal Server Error", { status: 500 }) },
    { case: "an empty 200 body", answer: () => new HttpResponse(null, { status: 200 }) },
    { case: "a malformed body", answer: () => HttpResponse.json({ ...USAGE, total_spend_usd: "lots", chat_threads_used: null }) },
    { case: "an HTML page", answer: () => new HttpResponse("<!doctype html><title>Oops</title>", { status: 200, headers: { "Content-Type": "text/html" } }) },
  ])("says only that usage is unavailable after $case, with a Retry that loads it (ST-12, BUG-50, BUG-11)", async ({ answer }) => {
    // The data layer reports a body outside the contract on the console; that is expected here.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.get("*/api/chat/usage", answer, { once: true }));
    const { user } = await openSettings();
    const usage = group("AI usage");
    expect(await within(usage).findByRole("alert")).toHaveTextContent("Usage data unavailable.");
    expect(usage).toHaveTextContent("Your budget still applies while this is down. Courses, schedules and the watchlist don’t use it.");
    expect(usage).not.toHaveTextContent(/backend|reachable|\$0\.00/i);
    // The rest of the page is still there.
    expect(group("Theme")).toBeInTheDocument();

    await user.click(within(usage).getByRole("button", { name: "Retry" }));
    expect(await within(usage).findByText("Chat threads")).toBeInTheDocument();
    expect(within(usage).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the figures on screen when a later refresh fails", async () => {
    const { queryClient } = await openSettings();
    const usage = group("AI usage");
    await within(usage).findByText("Chat threads");
    server.use(http.get("*/api/chat/usage", () => new HttpResponse("Internal Server Error", { status: 500 })));
    await queryClient.refetchQueries({ queryKey: queryKeys.usage() });
    expect(row(usage, "Chat threads")).toHaveTextContent("3 / 30");
    expect(within(usage).queryByText("Usage data unavailable.")).not.toBeInTheDocument();
  });
});

describe("Settings: theme (ST-18)", () => {
  it("offers System, Light and Dark, applies the choice and saves it on this browser", async () => {
    const { user } = await openSettings();
    const theme = within(group("Theme")).getByRole("radiogroup", { name: "Theme" });
    expect(within(theme).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["System", "Light", "Dark"]);
    expect(within(theme).getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    expect(group("Theme")).toHaveTextContent("System follows your device, which is set to light right now. Saved on this browser.");

    await user.click(within(theme).getByRole("radio", { name: "Dark" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    expect(window.localStorage.getItem("gq-theme")).toBe("dark");
    expect(within(group("Theme")).getByRole("status")).toHaveTextContent("Always dark on this browser, whatever your device is set to.");

    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
    expect(within(theme).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    expect(window.localStorage.getItem("gq-theme")).toBe("light");

    await user.click(within(theme).getByRole("radio", { name: "System" }));
    expect(window.localStorage.getItem("gq-theme")).toBe("system");
    expect(group("Theme")).toHaveTextContent("System follows your device");
  });
});

describe("Settings: support and contact (ST-13, ST-14, ST-19)", () => {
  it("links feedback, the address, donations, GitHub and LinkedIn, each the right way (ST-13, ST-14, BUG-69)", async () => {
    await openSettings();
    const support = group("Support and contact");
    expect(within(support).getByRole("link", { name: "Send feedback" })).toHaveAttribute(
      "href",
      "mailto:meet@goodbyequest.com?subject=GoodbyeQuest%20feedback",
    );
    expect(within(support).getByRole("link", { name: "meet@goodbyequest.com" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com");
    const coffee = within(support).getByRole("link", { name: /^Buy me a coffee/ });
    expect(coffee).toHaveAttribute("href", "https://buymeacoffee.com/coursematch");
    expect(coffee).toHaveAttribute("target", "_blank");
    expect(coffee).toHaveAttribute("rel", "noopener noreferrer");
    for (const [name, href] of [
      ["GitHub", "https://github.com/Coder-Meet"],
      ["LinkedIn", "https://www.linkedin.com/in/mp518"],
    ] as const) {
      const link = within(support).getByRole("link", { name: new RegExp(`^${name}`) });
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(support).toHaveTextContent("Free, with no ads and no paid tier. Meet pays the AI bills; donations help.");
  });

  it("prints the version the build carries, and makes no 'powered by' claim (ST-19)", async () => {
    await openSettings();
    const support = group("Support and contact");
    expect(support).toHaveTextContent(`Not affiliated with the University of Waterloo. Version ${packageJson.version}.`);
    expect(support).not.toHaveTextContent(/powered by/i);
  });
});

describe("Settings: sign out (ST-16, ST-17)", () => {
  it("signs out, forgets the student’s data on this browser and lands on the home page; /app then asks to sign in", async () => {
    const { user, router, queryClient } = await openSettings();
    await within(group("AI usage")).findByText("Chat threads");
    window.localStorage.setItem("gq:demo-user:draft", JSON.stringify({ version: 1, state: { text: "half a question" } }));

    await user.click(within(group("Session")).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(window.localStorage.getItem("gq:demo-user:draft")).toBeNull();
    expect(queryClient.getQueryData(queryKeys.usage())).toBeUndefined();

    await router.navigate("/app/settings");
    await waitFor(() => expect(router.state.location.pathname).toBe("/auth"));
  });
});

describe("Settings offline (G-26)", () => {
  it("draws the one offline strip under its head, saying how old the usage figures are", async () => {
    // Back online for the next test even if this one fails (the page is unmounted by then).
    onTestFinished(() => onlineManager.setOnline(true));
    await openSettings();
    await within(group("AI usage")).findByText("Chat threads");
    act(() => onlineManager.setOnline(false));
    const strips = screen.getAllByText(/^You’re offline\./);
    expect(strips).toHaveLength(1);
    expect(strips[0]).toHaveTextContent(/^You’re offline\. Showing AI usage figures as they were at \d\d:\d\d\. /);
    // Right under the page head, before the first group.
    const head = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(head.compareDocumentPosition(strips[0] ?? head) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strips[0]?.compareDocumentPosition(group("Account")) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    act(() => onlineManager.setOnline(true));
  });
});
