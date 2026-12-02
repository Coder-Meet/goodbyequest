import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { server } from "@/test/server";
import { BACKUP, deferred, openSchedule, PLAN_A, panel, pinToday } from "../testing/page";
import { scheduleAiStore } from "../stores/scheduleAiStore";

pinToday();
vi.setConfig({ testTimeout: 20_000 });

const QUESTION = "Can you fix the conflict between CS 479 and my MATH 135 tutorial?";

interface AssistBody {
  message: string;
  schedule_names: string[];
  attachments: string[];
  thread_id?: number;
}

/** The bodies of every message sent to Schedule AI during the test. */
function recordAsks(): AssistBody[] {
  const bodies: AssistBody[] = [];
  const listener = ({ request }: { request: Request }) => {
    if (request.method === "POST" && request.url.endsWith("/ai-assist")) void request.clone().json().then((body: AssistBody) => bodies.push(body));
  };
  server.events.on("request:start", listener);
  onTestFinished(() => server.events.removeListener("request:start", listener));
  return bodies;
}

const box = () => screen.getByRole("textbox", { name: /^Ask Schedule AI about/ });

async function openConversation(user: Awaited<ReturnType<typeof openSchedule>>["user"]) {
  await user.click(screen.getByRole("button", { name: "Ask AI" }));
  return screen.findByRole("textbox", { name: /^Ask Schedule AI about/ });
}

async function ask(user: Awaited<ReturnType<typeof openSchedule>>["user"], text: string) {
  await user.type(box(), text);
  await user.keyboard("{Enter}");
}

/** Picks another schedule from the head's menu and waits for the page to be on it. */
async function switchTo(user: Awaited<ReturnType<typeof openSchedule>>["user"], name: RegExp) {
  await user.click(screen.getByRole("button", { name: /^Schedule: / }));
  await user.click(await screen.findByRole("menuitemradio", { name }));
  await waitFor(() => expect(screen.getByRole("button", { name: /^Schedule: / })).toHaveTextContent(name));
}

const WAITING = "Waiting for Schedule AI";

/**
 * Asks for CS 341 on a new, empty schedule, where the demo's agent proposes a section of each of
 * the course's types (P1, P2, …), and returns the card the proposals are on.
 */
async function proposeCs341(user: Awaited<ReturnType<typeof openSchedule>>["user"]) {
  await user.click(screen.getByRole("button", { name: /^Schedule: / }));
  await user.click(await screen.findByRole("menuitem", { name: "New schedule" }));
  await user.click(await screen.findByRole("button", { name: "Create schedule" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /^Schedule: / })).toHaveTextContent("Schedule 3"));
  await openConversation(user);
  await ask(user, "Add CS 341");
  return within(panel()).findByRole("group", { name: "Proposed changes" });
}

/** The week's dashed blocks for one proposal, by its tag ("P2"). */
const proposedBlocks = (tag: string) => screen.queryAllByRole("button", { name: new RegExp(`${tag}, proposed by Schedule AI, not applied$`) });
/** The head's button that leads to the waiting proposals. */
const waitingButton = () => screen.queryByRole("button", { name: /\d+ changes? waiting$/ });

describe("Schedule AI (AI-01 to AI-20)", () => {
  it("opens from Ask AI and from the panel, and closes from its own head (AI-01)", async () => {
    const { user } = await openSchedule();
    await openConversation(user);
    expect(screen.getByRole("button", { name: "Ask AI" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(panel()).getByRole("button", { name: "Plan A details" }));
    expect(await within(panel()).findByRole("heading", { name: /^Conflicts/ })).toBeInTheDocument();
    await user.click(within(panel()).getByRole("button", { name: "Ask Schedule AI" }));
    expect(await screen.findByRole("textbox", { name: "Ask Schedule AI about Plan A" })).toBeInTheDocument();
  });

  it("starts a new conversation with three starters that fill the box and send nothing (AI-02, AI-03)", async () => {
    const asks = recordAsks();
    const { user } = await openSchedule();
    await openConversation(user);
    expect(screen.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeInTheDocument();
    expect(box()).toHaveAttribute("placeholder", "Ask about Plan A");
    const starters = ["Add CS 135", "Resolve conflicts", "Suggest electives"];
    for (const starter of starters) expect(screen.getByRole("button", { name: starter })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resolve conflicts" }));
    expect(box()).toHaveValue("Resolve conflicts");
    const limitsLine = "20 messages per conversation · 30 conversations · a $5.00 AI budget per account";
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent?.replace(/\s+/g, " ") === limitsLine)).toBeInTheDocument();
    expect(asks).toEqual([]);
  });

  it("counts characters once typing starts (AI-04)", async () => {
    const { user } = await openSchedule();
    await openConversation(user);
    await user.type(box(), "Add CS 135");
    expect(screen.getByText(/10 \/ 2000/)).toBeInTheDocument();
  });

  it("sends the question with every schedule’s name, waits, prints the answer, and keeps the thread for the next one (AI-06, AI-07, AI-20)", async () => {
    const asks = recordAsks();
    const hold = deferred();
    server.use(
      http.post("*/api/schedules/:id/ai-assist", async () => {
        await hold.promise;
        return undefined;
      }),
    );
    const { user, backend } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);
    expect(await screen.findByText(WAITING)).toBeInTheDocument();
    expect(box()).toHaveValue("");
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    hold.resolve();
    expect(await within(panel()).findByText(/overlap, and no other section of either course fits/)).toBeInTheDocument();
    expect(asks[0]).toEqual({ message: QUESTION, schedule_names: ["Plan A", "Backup (mostly online)"], attachments: [] });
    const threadId = scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId;
    expect(threadId).toEqual(expect.any(Number));
    expect(backend.db().thread(threadId ?? 0)?.scheduleId).toBe(PLAN_A);

    await ask(user, "And the tutorial?");
    await waitFor(() => expect(asks).toHaveLength(2));
    expect(asks[1]?.thread_id).toBe(threadId);
    await user.click(screen.getByRole("button", { name: "Conversations" }));
    expect(await within(panel()).findAllByRole("button", { name: /Schedule AI — Plan A/ })).toHaveLength(2);
    expect(within(panel()).getByRole("button", { name: /open now/ })).toHaveAttribute("aria-current", "true");
  });

  it("prints the answer as Markdown without its machine blocks, and puts its proposals on a card and on the week (AI-08)", async () => {
    const { user } = await openSchedule();
    const card = await proposeCs341(user);
    expect(card).toHaveTextContent("P1");
    expect(card).toHaveTextContent("CS 341");
    expect(within(panel()).getAllByRole("strong").length).toBeGreaterThan(0);
    expect(panel()).not.toHaveTextContent("schedule_changes");
    const proposed = screen.getAllByRole("button", { name: /^CS 341 LEC \d{3}, (Mon|Tue|Wed|Thu|Fri) .*P1, proposed by Schedule AI, not applied$/ });
    expect(proposed.length).toBeGreaterThan(0);
    for (const block of proposed) expect(block).toHaveAttribute("data-proposed");
    // The head's "changes waiting" leads to the card as Review does: the conversation closes, and the
    // card is scrolled to and takes the focus.
    const scrolled: string[] = [];
    // jsdom does not lay out, so it has no scrollIntoView of its own.
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value(this: Element) {
        scrolled.push(this.id);
      },
    });
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });
    await user.click(screen.getByRole("button", { name: "P1 P2 2 changes waiting" }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute("id", "sc-ai"));
    expect(scrolled).toEqual(["sc-ai"]);
    expect(screen.queryByRole("textbox", { name: /^Ask Schedule AI about/ })).not.toBeInTheDocument();
    // A proposal carries no dates: it is drawn while the term's classes run, not in the week before.
    await user.click(screen.getByRole("button", { name: "Previous week" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Jan 4 – 8, 2027" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /P1, proposed by Schedule AI, not applied$/ })).toHaveLength(0);
  });

  it("draws only what is still proposed: a row taken off the card and a dismissed card leave the week and the head (AI-08)", async () => {
    const { user } = await openSchedule();
    const card = await proposeCs341(user);
    expect(waitingButton()).toHaveAccessibleName("P1 P2 2 changes waiting");
    expect(proposedBlocks("P1").length).toBeGreaterThan(0);
    expect(proposedBlocks("P2").length).toBeGreaterThan(0);

    await user.click(within(card).getByRole("button", { name: "Remove P2 from this proposal" }));
    await waitFor(() => expect(proposedBlocks("P2")).toHaveLength(0));
    expect(proposedBlocks("P1").length).toBeGreaterThan(0);
    expect(waitingButton()).toHaveAccessibleName("P1 1 change waiting");

    await user.click(within(card).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(document.querySelectorAll("[data-proposed]")).toHaveLength(0));
    expect(waitingButton()).not.toBeInTheDocument();
  });

  it("keeps each schedule’s conversation its own: another schedule never sends this one’s thread (AI-09, BUG-12)", async () => {
    const asks = recordAsks();
    const { user } = await openSchedule();

    await openConversation(user);
    await ask(user, QUESTION);
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toEqual(expect.any(Number)));
    const planAThread = scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId;

    await switchTo(user, /Backup/);
    await openConversation(user);
    expect(screen.getByRole("heading", { name: "Ask Schedule AI about Backup (mostly online)" })).toBeInTheDocument();
    await ask(user, "Suggest electives");
    await waitFor(() => expect(asks).toHaveLength(2));
    expect(asks[1]?.thread_id).toBeUndefined();
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[BACKUP]?.threadId).toEqual(expect.any(Number)));
    expect(scheduleAiStore.getState().bySchedule[BACKUP]?.threadId).not.toBe(planAThread);

    // Back on Plan A, its own thread carries on.
    await switchTo(user, /Plan A/);
    await openConversation(user);
    await ask(user, "And the tutorial?");
    await waitFor(() => expect(asks).toHaveLength(3));
    expect(asks[2]?.thread_id).toBe(planAThread);
  });

  it("keeps a message on its way for one schedule out of another: no wait there, and Send works (AI-09, BUG-12)", async () => {
    const asks = recordAsks();
    const hold = deferred();
    server.use(
      http.post("*/api/schedules/:id/ai-assist", async ({ params }) => {
        if (Number(params.id) === PLAN_A) await hold.promise;
        return undefined;
      }),
    );
    const { user } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);
    expect(await within(panel()).findByText(WAITING)).toBeInTheDocument();

    await switchTo(user, /Backup/);
    await openConversation(user);
    expect(within(panel()).queryByText(WAITING)).not.toBeInTheDocument();
    expect(panel()).not.toHaveTextContent(QUESTION);
    await ask(user, "Suggest electives");
    await waitFor(() => expect(asks).toHaveLength(2));
    expect(asks[1]?.message).toBe("Suggest electives");
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[BACKUP]?.threadId).toEqual(expect.any(Number)));
    expect(within(panel()).queryByText(WAITING)).not.toBeInTheDocument();

    // Plan A's message is still on its way, and its wait is back with it.
    await switchTo(user, /Plan A/);
    await openConversation(user);
    expect(await within(panel()).findByText(WAITING)).toBeInTheDocument();
    expect(within(panel()).getByText(QUESTION)).toBeInTheDocument();
    hold.resolve();
    await waitFor(() => expect(within(panel()).queryByText(WAITING)).not.toBeInTheDocument());
  });

  it("lets go of a conversation the server no longer has and says so, instead of a Retry that cannot work (AI-10)", async () => {
    const asks = recordAsks();
    const { user } = await openSchedule();
    act(() => scheduleAiStore.setState({ bySchedule: { [PLAN_A]: { threadId: 777_777, draft: "" } } }));
    await openConversation(user);
    expect(
      await within(panel()).findByText("That conversation is gone from your account, perhaps deleted on another device. Your next message starts a new one."),
    ).toBeInTheDocument();
    expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBeNull();
    expect(within(panel()).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeInTheDocument();
    await ask(user, "Suggest electives");
    await waitFor(() => expect(asks).toHaveLength(1));
    expect(asks[0]?.thread_id).toBeUndefined();
    await waitFor(() => expect(within(panel()).queryByText(/That conversation is gone/)).not.toBeInTheDocument());
  });

  it("keeps a conversation that only failed to load, with its error and Retry, busy while it runs, and loads it on Retry (AI-10, BUG-11, lead ruling 13g)", async () => {
    let fail = true;
    const hold = deferred();
    server.use(
      http.get("*/api/schedules/:id/ai-threads/:threadId/messages", async () => {
        if (fail) return HttpResponse.json({ detail: "Internal Server Error" }, { status: 500 });
        await hold.promise;
        return undefined;
      }),
    );
    const { user } = await openSchedule();
    act(() => scheduleAiStore.setState({ bySchedule: { [PLAN_A]: { threadId: 9310, draft: "" } } }));
    await openConversation(user);
    expect(await within(panel()).findByText("This conversation didn’t load. Your messages are kept with your account.")).toBeInTheDocument();
    expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBe(9310);
    expect(panel()).not.toHaveTextContent(/That conversation is gone/);

    fail = false;
    await user.click(within(panel()).getByRole("button", { name: "Retry" }));
    const busy = within(panel()).getByRole("button", { name: "Retry" });
    await waitFor(() => expect(busy).toHaveAttribute("aria-busy", "true"));
    expect(busy).toBeDisabled();
    expect(within(panel()).getByText(/didn’t load/)).toBeInTheDocument();
    expect(within(panel()).queryByText("Loading this conversation…")).not.toBeInTheDocument();
    hold.resolve();
    expect(await within(panel()).findByText(QUESTION)).toBeInTheDocument();
    expect(within(panel()).queryByText(/didn’t load/)).not.toBeInTheDocument();
    expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBe(9310);
  });

  it("says the conversations list didn’t load, with Retry that reads it again, busy while it runs (AI-10, BUG-11, lead ruling 13g)", async () => {
    let fail = true;
    const hold = deferred();
    server.use(
      http.get("*/api/schedules/:id/ai-threads", async () => {
        if (fail) return HttpResponse.json({ detail: "Internal Server Error" }, { status: 500 });
        await hold.promise;
        return undefined;
      }),
    );
    const { user } = await openSchedule();
    await openConversation(user);
    await user.click(screen.getByRole("button", { name: "Conversations" }));
    expect(await within(panel()).findByText("Your conversations didn’t load.")).toBeInTheDocument();
    expect(within(panel()).queryByText("No chat history yet for this schedule.")).not.toBeInTheDocument();

    fail = false;
    await user.click(within(panel()).getByRole("button", { name: "Retry" }));
    const busy = within(panel()).getByRole("button", { name: "Retry" });
    await waitFor(() => expect(busy).toHaveAttribute("aria-busy", "true"));
    expect(within(panel()).getByText("Your conversations didn’t load.")).toBeInTheDocument();
    expect(within(panel()).queryByText("Loading conversations…")).not.toBeInTheDocument();
    hold.resolve();
    expect(await within(panel()).findByRole("button", { name: /Schedule AI — Plan A/ })).toBeInTheDocument();
    expect(within(panel()).queryByText("Your conversations didn’t load.")).not.toBeInTheDocument();
  });

  it("opens a past conversation and continues that thread; New conversation clears it (AI-10, AI-11, AI-13)", async () => {
    const asks = recordAsks();
    const { user } = await openSchedule();
    await openConversation(user);
    await user.click(screen.getByRole("button", { name: "Conversations" }));
    const row = await within(panel()).findByRole("button", { name: /Schedule AI — Plan A/ });
    expect(row).toHaveTextContent(/\d+ Nov, \d\d:\d\d · 2 messages/);
    await user.click(row);
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBe(9310));
    await ask(user, "Is CS 479 still full?");
    await waitFor(() => expect(asks).toHaveLength(1));
    expect(asks[0]?.thread_id).toBe(9310);

    await user.type(box(), "half typed");
    await user.click(screen.getByRole("button", { name: "New conversation" }));
    expect(scheduleAiStore.getState().bySchedule[PLAN_A]).toEqual({ threadId: null, draft: "" });
    expect(screen.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeInTheDocument();
  });

  it("deletes a conversation after asking, from a visible button that never opens it (AI-12, BUG-14)", async () => {
    const { user, backend } = await openSchedule();
    await openConversation(user);
    await user.click(screen.getByRole("button", { name: "Conversations" }));
    await user.click(await within(panel()).findByRole("button", { name: /^Delete the conversation from/ }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this conversation?" });
    expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId ?? null).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Delete conversation" }));
    expect(await within(panel()).findByText("No chat history yet for this schedule.")).toBeInTheDocument();
    expect(backend.db().thread(9310)).toBeUndefined();
  });

  it("starts a new conversation when the one open is deleted, with its draft cleared and no note that it is gone (AI-12, AI-13)", async () => {
    const { user } = await openSchedule();
    await openConversation(user);
    await user.click(screen.getByRole("button", { name: "Conversations" }));
    await user.click(await within(panel()).findByRole("button", { name: /Schedule AI — Plan A/ }));
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBe(9310));
    await user.type(box(), "half typed");

    await user.click(screen.getByRole("button", { name: "Conversations" }));
    await user.click(await within(panel()).findByRole("button", { name: /^Delete the conversation from/ }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete conversation" }));
    await within(panel()).findByText("No chat history yet for this schedule.");
    expect(scheduleAiStore.getState().bySchedule[PLAN_A]).toEqual({ threadId: null, draft: "" });
    await user.click(screen.getByRole("button", { name: "Back to the conversation" }));
    expect(screen.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeInTheDocument();
    expect(within(panel()).queryByText(/That conversation is gone/)).not.toBeInTheDocument();
  });

  it("announces an answer once it arrives, and nothing when a thread or the history opens (AI-07)", async () => {
    const { user } = await openSchedule();
    await openConversation(user);
    const news = () => within(panel()).getAllByRole("status").map((status) => status.textContent ?? "");
    await user.click(screen.getByRole("button", { name: "Conversations" }));
    await user.click(await within(panel()).findByRole("button", { name: /Schedule AI — Plan A/ }));
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBe(9310));
    expect(news().join("")).not.toMatch(/answered/);
    expect(panel().querySelector("[aria-live]")).toBeNull();

    await ask(user, "Is CS 479 still full?");
    await waitFor(() => expect(news().some((line) => /^Schedule AI answered( with .+ proposed changes?)?\.$/.test(line))).toBe(true));
  });

  it("keeps a message that is on its way when the student leaves the page and comes back (AI-16)", async () => {
    const hold = deferred();
    server.use(
      http.post("*/api/schedules/:id/ai-assist", async () => {
        await hold.promise;
        return undefined;
      }),
    );
    const { user, router } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);
    expect(await screen.findByText(WAITING)).toBeInTheDocument();
    await act(() => router.navigate("/app/settings"));
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await act(() => router.navigate(`/app/schedule?schedule=${PLAN_A}`));
    await screen.findByRole("button", { name: /^Schedule: / });
    expect(await within(panel()).findByText(WAITING)).toBeInTheDocument();
    expect(within(panel()).getByText(`“${QUESTION}”`)).toBeInTheDocument();
    hold.resolve();
    await waitFor(() => expect(within(panel()).queryByText(WAITING)).not.toBeInTheDocument());
  });

  it("puts a failed question back in the box with an error row and Retry, never an answer reading Error (AI-18)", async () => {
    let fail = true;
    server.use(http.post("*/api/schedules/:id/ai-assist", () => (fail ? HttpResponse.error() : undefined)));
    const { user } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);
    const row = await within(panel()).findByRole("alert");
    expect(row).toHaveTextContent("Schedule AI couldn’t answer that one.");
    expect(box()).toHaveValue(QUESTION);
    expect(panel()).not.toHaveTextContent(/^Error/);
    fail = false;
    await user.click(within(row).getByRole("button", { name: /Retry|Try again/ }));
    expect(await within(panel()).findByText(/overlap, and no other section of either course fits/)).toBeInTheDocument();
  });

  it("treats a turn the server reports it did not answer as a failure: the designed row, Retry, the question back, the apology never printed (rehearsal 2026-11-27)", async () => {
    const asks = recordAsks();
    const { user } = await openSchedule({ scenario: "ai-error" });
    await openConversation(user);
    await ask(user, QUESTION);
    const row = await within(panel()).findByRole("alert");
    expect(row).toHaveTextContent("Schedule AI couldn’t answer that one.");
    expect(row).toHaveTextContent("Your question is back in the box below. Plan A is unchanged.");
    expect(box()).toHaveValue(QUESTION);
    expect(panel()).not.toHaveTextContent(/encountered an error/);
    expect(screen.queryByText("Schedule AI answered.")).not.toBeInTheDocument();
    // The question is in the box, so the stored turn is not printed as well.
    expect(within(panel()).queryByText(QUESTION, { ignore: "script, style, textarea" })).not.toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Retry" }));
    expect(await within(panel()).findByText(/overlap, and no other section of either course fits/)).toBeInTheDocument();
    // The retry continued the thread the failed turn was stored in, which now prints that turn as history.
    await waitFor(() => expect(asks).toHaveLength(2));
    expect(asks[1]?.thread_id).toBeDefined();
    expect(within(panel()).getByText("Schedule AI couldn’t answer that one.")).toBeInTheDocument();
    expect(within(panel()).getByText("It didn’t count toward this conversation’s 20 messages.")).toBeInTheDocument();
    expect(within(panel()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says a message the server stored was sent when neither its answer nor the conversation can be read: no failure, no Retry, an empty box", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let sent = false;
    server.use(
      http.post("*/api/schedules/:id/ai-assist", () => {
        sent = true;
        return HttpResponse.json({ response: "Stored.", status: "ok", proposed_changes: [], thread_id: 9330, is_locked: false, messages_remaining: "?" });
      }),
      // A field the answer and the stored conversations share drifted; before the send the demo answers.
      http.get("*/api/schedules/:id/ai-threads", () => (sent ? HttpResponse.json([{ id: 9330, message_count: "?" }]) : undefined)),
    );
    const { user } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);

    expect(await within(panel()).findByText("Your message was sent, but Schedule AI’s reply couldn’t be shown here.")).toBeVisible();
    expect(within(panel()).getByText(/^It is saved with the conversation\. If Schedule AI couldn’t answer it, .* so you can ask again\.$/)).toBeVisible();
    expect(box()).toHaveValue("");
    expect(within(panel()).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("words the server’s deadline like any timeout, with Retry", async () => {
    const { user } = await openSchedule({ scenario: "ai-timeout" });
    await openConversation(user);
    await ask(user, QUESTION);
    const row = await within(panel()).findByRole("alert");
    expect(row).toHaveTextContent("Schedule AI couldn’t answer that one.");
    expect(within(row).getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(box()).toHaveValue(QUESTION);
  });

  it("shows the designed unavailable state while the assistant is still loading (not_ready)", async () => {
    server.use(
      http.post("*/api/schedules/:id/ai-assist", () =>
        HttpResponse.json({ response: "Warming up", status: "not_ready", proposed_changes: [], target_schedule_id: PLAN_A, target_schedule_name: "Plan A", thread_id: null, is_locked: false, messages_remaining: -1 }),
      ),
    );
    const { user } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);
    const row = await within(panel()).findByRole("alert");
    expect(row).toHaveTextContent("Schedule AI is unavailable right now.");
    expect(box()).toHaveValue(QUESTION);
    expect(panel()).not.toHaveTextContent("Warming up");
  });

  it("prints an answer that stopped at the step limit with its note (a status Schedule AI may send later; chat sends it today)", async () => {
    const at = "2026-11-27 18:20:34.864540+00:00";
    server.use(
      http.get("*/api/schedules/:id/ai-threads/9310/messages", () =>
        HttpResponse.json({
          thread_id: 9310,
          title: "Schedule AI — Plan A",
          is_locked: false,
          messages_remaining: 19,
          messages: [
            { id: 93101, role: "user", content: "Compare every lab", created_at: at, status: "step_limit" },
            { id: 93102, role: "assistant", content: "Here are the first labs I checked.", created_at: at, status: "step_limit" },
          ],
        }),
      ),
    );
    const { user } = await openSchedule();
    await openConversation(user);
    await user.click(within(panel()).getByRole("button", { name: "Conversations" }));
    await user.click(await within(panel()).findByRole("button", { name: /Schedule AI — Plan A/ }));
    expect(await within(panel()).findByText("Here are the first labs I checked.")).toBeInTheDocument();
    expect(within(panel()).getByText(/Schedule AI stopped before finishing, so this answer may be incomplete/)).toBeInTheDocument();
  });

  it("prints a stored failed turn of a past conversation as a failure; the last one can put its question back in the box", async () => {
    const { user, backend } = await openSchedule();
    const db = backend.db();
    const at = db.nowMicros();
    db.account.messages.push(
      { id: 93001, threadId: 9310, role: "user", content: "Which lab fits?", toolCalls: [], createdAt: at, status: "error" },
      { id: 93002, threadId: 9310, role: "assistant", content: "I encountered an error: 503. Please try again.", toolCalls: [], createdAt: at + 1, status: "error" },
    );
    await openConversation(user);
    await user.click(within(panel()).getByRole("button", { name: "Conversations" }));
    await user.click(await within(panel()).findByRole("button", { name: /Schedule AI — Plan A/ }));
    expect(await within(panel()).findByText("Which lab fits?")).toBeInTheDocument();
    expect(within(panel()).getByText("Schedule AI couldn’t answer that one.")).toBeInTheDocument();
    expect(panel()).not.toHaveTextContent(/encountered an error/);
    expect(within(panel()).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(within(panel()).getByRole("button", { name: "Ask again" }));
    expect(box()).toHaveValue("Which lab fits?");
  });

  it("after a server failure, continues the thread the server made, so a retry starts no new one (AI-19, BE-01)", async () => {
    const asks = recordAsks();
    const { user, backend } = await openSchedule({ scenario: "schedule-ai-down" });
    await openConversation(user);
    await ask(user, QUESTION);
    expect(await within(panel()).findByText("Schedule AI is unavailable right now.")).toBeInTheDocument();
    const made = backend.db().account.threads.filter((thread) => thread.type === "schedule_ai" && thread.scheduleId === PLAN_A).sort((a, b) => b.id - a.id)[0];
    await waitFor(() => expect(scheduleAiStore.getState().bySchedule[PLAN_A]?.threadId).toBe(made?.id));
    await user.click(within(panel()).getByRole("button", { name: /Retry|Try again/ }));
    await waitFor(() => expect(asks).toHaveLength(2));
    expect(asks[1]?.thread_id).toBe(made?.id);
  });

  it("attaches files by the picker, names a refused one, uploads first, and keeps the text and files when an upload fails (AI-05, AI-14, AI-15)", async () => {
    const asks = recordAsks();
    const uploads: string[] = [];
    let refuse = true;
    server.use(
      http.post("*/api/chat/upload", async ({ request }) => {
        const file = (await request.formData()).get("file");
        const name = file === null || typeof file === "string" ? "?" : file.name;
        uploads.push(name);
        if (refuse) return HttpResponse.json({ detail: "File too large (12.0MB). Max: 10MB" }, { status: 413 });
        return HttpResponse.json({ file_id: "000000000009_pdf", filename: name, file_type: "pdf", context: `context of ${name}` });
      }),
    );
    await openSchedule();
    // The picker's own filter is not the only check: a file that slips past it is named, not dropped (AI-15).
    const user = userEvent.setup({ applyAccept: false });
    await user.click(screen.getByRole("button", { name: "Ask AI" }));
    await screen.findByRole("textbox", { name: /^Ask Schedule AI about/ });
    const input = panel().querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("The composer has no file input");
    await user.upload(input, [new File(["%PDF-1.4"], "audit.pdf", { type: "application/pdf" }), new File(["x"], "notes.docx", { type: "application/msword" })]);
    expect(within(panel()).getByRole("button", { name: "Remove audit.pdf" })).toBeInTheDocument();
    expect(within(panel()).getByText(/notes\.docx wasn’t attached\./)).toBeInTheDocument();

    await ask(user, "Read my audit");
    expect(await screen.findByText("Upload failed: That file is too large to upload.")).toBeInTheDocument();
    expect(asks).toEqual([]);
    expect(box()).toHaveValue("Read my audit");
    expect(within(panel()).getByRole("button", { name: "Remove audit.pdf" })).toBeInTheDocument();

    refuse = false;
    await user.keyboard("{Enter}");
    await waitFor(() => expect(asks).toHaveLength(1));
    expect(uploads).toEqual(["audit.pdf", "audit.pdf"]);
    expect(asks[0]).toMatchObject({ message: "Read my audit", attachments: ["context of audit.pdf"] });
    await waitFor(() => expect(box()).toHaveValue(""));
    expect(within(panel()).queryByRole("button", { name: "Remove audit.pdf" })).not.toBeInTheDocument();
  });

  it("prints no empty answer: one that was only machine blocks, with no card kept for it, is left out (BUG-65)", async () => {
    server.use(
      http.get("*/api/schedules/:id/ai-threads/:threadId/messages", () =>
        HttpResponse.json({
          thread_id: 9310,
          title: "Schedule AI — Plan A",
          is_locked: false,
          messages_remaining: 18,
          messages: [
            { id: 1, role: "user", content: "Move my tutorial", created_at: "2026-11-18 22:40:15.902377+00:00" },
            { id: 2, role: "assistant", content: '```schedule_changes\n[{"action": "remove", "section_id": 6247}]\n```', created_at: "2026-11-18 22:40:25.902377+00:00" },
            { id: 3, role: "user", content: "Thanks", created_at: "2026-11-18 22:41:15.902377+00:00" },
            { id: 4, role: "assistant", content: "Glad to help.", created_at: "2026-11-18 22:41:25.902377+00:00" },
          ],
        }),
      ),
    );
    const { user } = await openSchedule();
    // Set once the student's stores are attached, so loading them cannot reset it.
    act(() => scheduleAiStore.setState({ bySchedule: { [PLAN_A]: { threadId: 9310, draft: "" } } }));
    await openConversation(user);
    expect(await within(panel()).findByText("Glad to help.")).toBeInTheDocument();
    expect(within(panel()).getByText("Move my tutorial")).toBeInTheDocument();
    // Each printed answer opens with its "SCHEDULE AI · time" key; only the second answer has one.
    const keys = Array.from(panel().querySelectorAll("p.type-label")).filter((key) => key.textContent?.startsWith("Schedule AI") === true);
    expect(keys).toHaveLength(1);
  });

  it("shows the server’s sentence at a limit and the next step instead of the box (AI-17)", async () => {
    server.use(
      http.post("*/api/schedules/:id/ai-assist", () =>
        HttpResponse.json({ detail: { error: "thread_message_limit", message: "This conversation has reached its 20-message limit. Please start a new AI chat." } }, { status: 429 }),
      ),
    );
    const { user } = await openSchedule();
    await openConversation(user);
    await ask(user, QUESTION);
    expect(await within(panel()).findByText("This conversation has reached its 20-message limit. Please start a new AI chat.")).toBeInTheDocument();
    expect(within(panel()).getByText("Start a new conversation to keep asking about Plan A.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Ask Schedule AI about/ })).not.toBeInTheDocument();
    expect(within(panel()).getAllByRole("button", { name: "New conversation" }).length).toBeGreaterThan(0);
  });
});
