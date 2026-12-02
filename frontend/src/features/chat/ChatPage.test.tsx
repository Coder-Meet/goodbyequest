import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TIMEOUT_BUDGET_MS } from "@/api";
import { DEMO_USER } from "@/demo/demoSession";
import { fakeFile } from "@/features/ai-kit/testing/files";
import { setStoreUser } from "@/stores/createUserStore";
import { buildThreadDetail } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import { failThenHold } from "@/test/failThenHold";
import { server } from "@/test/server";
import { resetChatSession } from "./state/chatSession";
import { STILL_HERE_MS } from "./state/pageLeaving";
import { QUICK_PROMPTS } from "./components/Welcome";

// The whole app renders for each test, and a few wait out the chat's own timers.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  resetChatSession();
  vi.useRealTimers();
});

type Options = Parameters<typeof renderWithProviders>[0];

/** Opens the chat and waits for its head. */
async function openChat(route = "/app/chat", options: Omit<Options, "route"> = {}) {
  const page = renderWithProviders({ route, ...options });
  // The chat's code is the largest of any page (Markdown included); its first import is slow.
  await screen.findByRole("region", { name: "Conversation" }, { timeout: 20_000 });
  return page;
}

const conversation = () => within(screen.getByRole("region", { name: "Conversation" }));
const box = () => screen.getByRole("textbox", { name: "Message" });
/** The conversation's title in the page head (the page's h1 is "AI Chat"). */
const heading = () => screen.getByRole("heading", { level: 2, name: (_name, element) => element.closest("header") !== null });
const railChats = () => within(screen.getByRole("list", { name: "Chats" }));
const storageKey = (name: string) => `gq:${DEMO_USER.id}:${name}`;

function store(name: string, state: unknown) {
  window.localStorage.setItem(storageKey(name), JSON.stringify({ version: 1, state }));
}

/** A promise the test settles by hand, to hold a request in flight. */
function gate() {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** Holds POST /api/chat/message until the test opens the gate, then lets the demo backend answer. */
function holdReplies() {
  const held = gate();
  server.use(
    http.post("*/api/chat/message", async () => {
      await held.promise;
      return undefined;
    }),
  );
  return held;
}

/** Every chat request the app sends while the test runs, as "POST /api/chat/message". */
function recordChatRequests(): string[] {
  const requests: string[] = [];
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/chat/")) requests.push(`${request.method} ${path}`);
  });
  return requests;
}

describe("arriving (CH-01 to CH-04)", () => {
  it("greets a first-time student with what the advisor reads, six quick prompts and the limits (CH-01)", async () => {
    await openChat("/app/chat", { scenario: "empty" });
    expect(await screen.findByRole("heading", { name: "Ask about courses, sections, professors or your week." })).toBeVisible();
    expect(within(screen.getByRole("list", { name: "Quick prompts" })).getAllByRole("button").map((button) => button.textContent)).toEqual([...QUICK_PROMPTS]);
    expect(conversation().getByText(/messages per thread/)).toHaveTextContent("15 messages per thread · 30 threads · a $5.00 AI budget per account");
    expect(heading()).toHaveTextContent("New chat");
    expect(railChats().getByText("No recent chats")).toBeVisible();
  });

  it("opens the most recent thread for a student who never opened one, in the URL (CH-02)", async () => {
    const { router } = await openChat();
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9301"));
    expect(await conversation().findByText("what do i need before CS 479?")).toBeVisible();
    expect(heading()).toHaveTextContent("Chat from 17 Nov");
    // Opening a thread reads nothing out; only an answer that ends a wait is announced.
    expect(screen.queryByText("The advisor answered.")).not.toBeInTheDocument();
  });

  it("opens the conversation open last (CH-02)", async () => {
    store("chat-ui", { lastOpen: 9288, drafts: {} });
    const { router } = await openChat();
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9288"));
    expect(await screen.findByRole("heading", { level: 2, name: "I need to take CS 341 next term. Which l…" })).toBeVisible();
  });

  it("keeps a new chat new after visiting another page (CH-03, BUG-33)", async () => {
    const { router, user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.click(railChats().getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(heading()).toHaveTextContent("New chat"));
    await act(() => router.navigate("/app/courses"));
    await act(() => router.navigate("/app/chat"));
    await screen.findByRole("region", { name: "Conversation" });
    expect(heading()).toHaveTextContent("New chat");
    expect(router.state.location.pathname).toBe("/app/chat");
  });

  it("opens a thread from its URL, and says so once when it does not exist (CH-04, CH-30)", async () => {
    const { router } = await openChat("/app/chat/424242");
    expect(await screen.findByText("That chat isn’t here any more, so this is a new one.")).toBeVisible();
    expect(router.state.location.pathname).toBe("/app/chat");
    expect(heading()).toHaveTextContent("New chat");
  });

  it("treats an address that cannot be a thread like a missing one (CH-04)", async () => {
    const { router } = await openChat("/app/chat/not-a-thread");
    expect(await screen.findByText("That chat isn’t here any more, so this is a new one.")).toBeVisible();
    expect(router.state.location.pathname).toBe("/app/chat");
  });

  it("forgets a stored thread that was deleted elsewhere instead of failing every send (CH-30, BUG-33)", async () => {
    store("chat-ui", { lastOpen: 777, drafts: { "thread:777": "my half question" } });
    const { router } = await openChat();
    expect(await screen.findByText("That chat isn’t here any more, so this is a new one.")).toBeVisible();
    expect(router.state.location.pathname).toBe("/app/chat");
    expect(box()).toHaveValue("my half question");
  });
});

describe("sending (CH-05 to CH-13)", () => {
  it("sends with Enter, shows the question at once, and lands the answer with its lookups and course chips (CH-05, CH-10, CH-13)", async () => {
    const held = holdReplies();
    const { user, router } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "Which CS 341 sections are open?{Enter}");

    expect(await conversation().findByText("Which CS 341 sections are open?")).toBeVisible();
    expect(conversation().getByText("Waiting for a reply")).toBeVisible();
    expect(box()).toHaveValue("");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/app\/chat\/\d+$/));
    expect(heading()).toHaveTextContent("Which CS 341 sections are open?");

    expect(screen.queryByText("The advisor answered.")).not.toBeInTheDocument();
    held.open();
    const lookups = await conversation().findByRole("list", { name: "What the advisor looked up" });
    expect(lookups).toBeVisible();
    expect(screen.getByText("The advisor answered.")).toHaveAttribute("role", "status");
    expect(conversation().getByText("Courses in this answer")).toBeVisible();
    expect(conversation().getByRole("link", { name: "CS 341" })).toHaveAttribute("href", "/app/courses/CS%20341");
    expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument();
  });

  it("creates the thread titled with the first 40 characters, and lists it after the first answer (CH-11, CH-12)", async () => {
    const { user, backend } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "Tell me about CS 341 and whether it is a good third course{Enter}");
    await conversation().findByRole("list", { name: "What the advisor looked up" });
    expect(await railChats().findByRole("link", { name: "Tell me about CS 341 and whether it is a…" })).toHaveAttribute("aria-current", "page");
    const thread = backend.db().account.threads.find((candidate) => candidate.type === "chat");
    expect(thread?.title).toBe("Tell me about CS 341 and whether it is a…");
  });

  it("sends nothing without text or files, and nothing twice while a reply is on its way (CH-05, CH-15, CH-16)", async () => {
    const held = holdReplies();
    const requests = recordChatRequests();
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await user.type(box(), "   {Enter}");
    expect(requests.filter((request) => request === "POST /api/chat/message")).toHaveLength(0);

    await user.clear(box());
    await user.type(box(), "First question{Enter}");
    await conversation().findByText("Waiting for a reply");
    await user.type(box(), "A follow-up I am typing meanwhile");
    expect(box()).toHaveValue("A follow-up I am typing meanwhile");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByText("Send is off while a reply is on its way. You can keep typing.")).toBeVisible();
    await user.type(box(), "{Enter}");
    expect(requests.filter((request) => request === "POST /api/chat/message")).toHaveLength(1);
    held.open();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
  });

  it("sends a quick prompt at once, keeping what was typed (CH-05)", async () => {
    const { user } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "something half typed");
    await user.click(screen.getByRole("button", { name: "Who teaches CS 135?" }));
    expect(await conversation().findByText("Who teaches CS 135?")).toBeVisible();
    expect(box()).toHaveValue("something half typed");
  });

  it("adds a line with Shift+Enter and counts characters (CH-06, CH-07, CH-43)", async () => {
    const { user } = await openChat("/app/chat", { scenario: "empty" });
    expect(screen.getByText("Answers can be wrong; check with UW before you enrol.")).toBeVisible();
    await user.type(box(), "line one{Shift>}{Enter}{/Shift}line two");
    expect(box()).toHaveValue("line one\nline two");
    expect(screen.getByText("17 / 2000")).toBeVisible();
  });
});

describe("answers bound to their thread (CH-14, CH-17, BUG-31)", () => {
  it("writes the answer into the thread it was asked in after the student opened another (CH-14)", async () => {
    const held = holdReplies();
    const { user, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Is CS 341 hard?{Enter}");
    await conversation().findByText("Waiting for a reply");

    await user.click(railChats().getByRole("link", { name: /easy humanities/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9254"));
    expect(await screen.findByRole("heading", { level: 2, name: /easy humanities/ })).toBeVisible();
    expect(conversation().queryByText("Is CS 341 hard?")).not.toBeInTheDocument();
    expect(screen.getByText("Send is off while a reply in another chat is on its way. You can keep typing.")).toBeVisible();

    held.open();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeDisabled());
    await waitFor(() => expect(screen.queryByText(/a reply in another chat/)).not.toBeInTheDocument());
    expect(conversation().queryByText("Is CS 341 hard?")).not.toBeInTheDocument();

    await user.click(railChats().getByRole("link", { name: /CS 341 next term/ }));
    expect(await conversation().findByText("Is CS 341 hard?")).toBeVisible();
    expect(conversation().getAllByText(/^Advisor/)).toHaveLength(3);
  });

  it("keeps a new chat’s answer out of the next new chat, also when its thread is created after that (CH-14)", async () => {
    const creating = gate();
    server.use(
      http.post("*/api/chat/threads", async () => {
        await creating.promise;
        return undefined;
      }),
    );
    const { user, router } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "What is CS 341?{Enter}");
    expect(await conversation().findByText("What is CS 341?")).toBeVisible();
    await user.click(railChats().getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(conversation().queryByText("What is CS 341?")).not.toBeInTheDocument());
    creating.open();
    expect(await railChats().findByRole("link", { name: "What is CS 341?" })).toBeVisible();
    expect(heading()).toHaveTextContent("New chat");
    expect(router.state.location.pathname).toBe("/app/chat");
    expect(conversation().queryByText("What is CS 341?")).not.toBeInTheDocument();
  });

  it("keeps a message bound to its thread while its file uploads, and offers nothing to send meanwhile (CH-14, BUG-31)", async () => {
    const uploading = gate();
    const sent: unknown[] = [];
    server.use(
      http.post("*/api/chat/upload", async () => {
        await uploading.promise;
        return undefined;
      }),
      http.post("*/api/chat/message", async ({ request }) => {
        sent.push(await request.clone().json());
        return undefined;
      }),
    );
    const requests = recordChatRequests();
    const { user, container } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("The composer has no file input.");
    await user.upload(input, [fakeFile("audit.pdf", "application/pdf")]);
    await user.type(box(), "About my audit{Enter}");

    await user.click(railChats().getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(heading()).toHaveTextContent("New chat"));
    const prompt = screen.getByRole("button", { name: "Who teaches CS 135?" });
    expect(prompt).toBeDisabled();
    await user.click(prompt);
    uploading.open();

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ message: "About my audit", thread_id: 9288 });
    expect(requests).not.toContain("POST /api/chat/threads");
    expect(heading()).toHaveTextContent("New chat");
    expect(conversation().queryByText("About my audit")).not.toBeInTheDocument();
  });

  it("keeps a message whose file is uploading on its way across another page, and sends it once (CH-05, CH-17)", async () => {
    const uploading = gate();
    const sent: unknown[] = [];
    server.use(
      http.post("*/api/chat/upload", async () => {
        await uploading.promise;
        return undefined;
      }),
      http.post("*/api/chat/message", async ({ request }) => {
        sent.push(await request.clone().json());
        return undefined;
      }),
    );
    const queued = () => screen.queryByRole("group", { name: "Attached files" });
    const { user, container, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("The composer has no file input.");
    await user.upload(input, [fakeFile("audit.pdf", "application/pdf")]);
    await user.type(box(), "About my audit{Enter}");

    await act(() => router.navigate("/app/settings"));
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await act(() => router.navigate("/app/chat/9288"));
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });

    // As the page that sent it showed it: in its box with its file going up, and nothing to send.
    expect(box()).toHaveValue("About my audit");
    expect(queued()).toHaveTextContent("audit.pdfUploading");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByText("Send is off while your files upload.")).toBeVisible();
    await user.type(box(), "{Enter}");
    uploading.open();

    expect(await conversation().findByText("About my audit")).toBeVisible();
    expect(box()).toHaveValue("");
    expect(queued()).not.toBeInTheDocument();
    await waitFor(() => expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument());
    expect(sent).toEqual([expect.objectContaining({ message: "About my audit", thread_id: 9288, attachments: [expect.any(String)] })]);
  });

  /** Uploads answer 500 once the test opens the gate, while `failing` says so; then the demo backend answers. */
  function holdFailingUploads() {
    const uploading = gate();
    const state = { failing: true };
    server.use(
      http.post("*/api/chat/upload", async () => {
        if (!state.failing) return undefined;
        await uploading.promise;
        return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }),
    );
    return { open: uploading.open, stopFailing: () => (state.failing = false) };
  }

  /** Every message body the server receives. */
  function recordSentMessages(): unknown[] {
    const sent: unknown[] = [];
    server.use(
      http.post("*/api/chat/message", async ({ request }) => {
        sent.push(await request.clone().json());
        return undefined;
      }),
    );
    return sent;
  }

  const queued = () => screen.queryByRole("group", { name: "Attached files" });

  async function attachAndSend(user: Awaited<ReturnType<typeof openChat>>["user"], container: HTMLElement, text: string) {
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("The composer has no file input.");
    await user.upload(input, [fakeFile("audit.pdf", "application/pdf")]);
    await user.type(box(), `${text}{Enter}`);
  }

  it("keeps the text and the file in the box when an upload fails, and sends once when Send is pressed again (CH-08)", async () => {
    const uploads = holdFailingUploads();
    const sent = recordSentMessages();
    const { user, container } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await attachAndSend(user, container, "About my audit");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    uploads.open();
    expect(await screen.findByText(/^Upload failed:/)).toBeVisible();
    expect(box()).toHaveValue("About my audit");
    expect(queued()).toHaveTextContent("audit.pdf");
    const send = screen.getByRole("button", { name: "Send" });
    await waitFor(() => expect(send).toBeEnabled());
    expect(screen.queryByText("Send is off while your files upload.")).not.toBeInTheDocument();
    expect(sent).toHaveLength(0);

    uploads.stopFailing();
    await user.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ message: "About my audit", thread_id: 9288, attachments: [expect.any(String)] });
  });

  it("keeps a file in the box when its upload fails after the student left and came back, removable, with Send working (CH-08)", async () => {
    const uploads = holdFailingUploads();
    const sent = recordSentMessages();
    const { user, container, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await attachAndSend(user, container, "About my audit");

    await act(() => router.navigate("/app/settings"));
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await act(() => router.navigate("/app/chat/9288"));
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    expect(queued()).toHaveTextContent("audit.pdfUploading");

    uploads.open();
    await waitFor(() => expect(queued()).not.toHaveTextContent("Uploading"));
    expect(queued()).toHaveTextContent("audit.pdf");
    expect(box()).toHaveValue("About my audit");
    await user.click(screen.getByRole("button", { name: "Remove audit.pdf" }));
    expect(queued()).not.toBeInTheDocument();

    const send = screen.getByRole("button", { name: "Send" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ message: "About my audit", thread_id: 9288, attachments: [] });
  });

  it("finishes a message while the student is on another page, and shows the answer on return (CH-17)", async () => {
    const held = holdReplies();
    const { user, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Is CS 341 hard?{Enter}");
    await conversation().findByText("Waiting for a reply");
    await act(() => router.navigate("/app/settings"));
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await act(() => router.navigate("/app/chat/9288"));
    expect(await conversation().findByText("Waiting for a reply")).toBeVisible();
    held.open();
    await waitFor(() => expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument());
    expect(conversation().getByText("Is CS 341 hard?")).toBeVisible();
  });
});

/** The reworked backend answers a failed turn with HTTP 200 and a `status` (rehearsal, 2026-11-27). */
describe("a turn the server reports it did not answer", () => {
  const ERROR_LINE = "The advisor couldn’t answer that one.";
  const TIMEOUT_LINE = "That query was a bit complex and timed out. Try breaking it into smaller questions.";
  const SERVER_APOLOGY = /encountered an error|took too long/;
  /** Text printed in the conversation, not what is back in the box. */
  const PRINTED_ONLY = "script, style, textarea";

  it("shows the designed error with Retry and the message back in the box, never the server’s apology as an answer; Retry asks again", async () => {
    const { user } = await openChat("/app/chat/9288", { scenario: "ai-error" });
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const advisorTurns = conversation().getAllByText(/^Advisor/).length;
    await user.type(box(), "Which tutorial fits?{Enter}");
    const row = await screen.findByRole("alert");
    expect(row).toHaveTextContent(ERROR_LINE);
    expect(row).toHaveTextContent("Your message is back in the box below.");
    expect(box()).toHaveValue("Which tutorial fits?");
    expect(conversation().queryByText(SERVER_APOLOGY)).not.toBeInTheDocument();
    // The stored turn stays out while the row stands for it: the question is in the box, not printed twice.
    expect(conversation().queryByText("Which tutorial fits?", { ignore: PRINTED_ONLY })).not.toBeInTheDocument();
    expect(conversation().getAllByText(/^Advisor/)).toHaveLength(advisorTurns);
    expect(screen.queryByText("The advisor answered.")).not.toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(conversation().getAllByText(/^Advisor/)).toHaveLength(advisorTurns + 1));
    expect(box()).toHaveValue("");
    expect(screen.getByText("The advisor answered.")).toBeInTheDocument();
    // The first attempt is history now: its question, and the failure in place of a reply, not read out.
    expect(conversation().getAllByText("Which tutorial fits?", { ignore: PRINTED_ONLY })).toHaveLength(2);
    expect(conversation().getByText(ERROR_LINE)).toBeVisible();
    expect(conversation().getByText("It didn’t count toward this chat’s 15 messages.")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(conversation().queryByRole("button", { name: "Ask again" })).not.toBeInTheDocument();
  });

  it("words the server’s deadline as the timeout, without claiming the thread was checked", async () => {
    const { user } = await openChat("/app/chat/9288", { scenario: "ai-timeout" });
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Compare every lecture{Enter}");
    const row = await screen.findByRole("alert");
    expect(row).toHaveTextContent(TIMEOUT_LINE);
    expect(row).toHaveTextContent("Your message is back in the box below.");
    expect(row).not.toHaveTextContent("We checked the thread");
    expect(within(row).getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(box()).toHaveValue("Compare every lecture");
  });

  it("starts a new chat’s thread for the failed turn and keeps the message for Retry", async () => {
    const { user } = await openChat("/app/chat/9288", { scenario: "ai-error" });
    await user.click(railChats().getByRole("button", { name: "New chat" }));
    await user.type(box(), "Hello there{Enter}");
    expect(await screen.findByText(ERROR_LINE)).toBeVisible();
    expect(box()).toHaveValue("Hello there");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("prints an answer that stopped at the step limit, with its note", async () => {
    const { user } = await openChat("/app/chat/9288", { scenario: "ai-step-limit" });
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Compare every CS course{Enter}");
    expect(await conversation().findByText(/stopped before finishing, so this answer may be incomplete/)).toBeVisible();
    expect(screen.getByText("The advisor answered.")).toBeInTheDocument();
    expect(box()).toHaveValue("");
  });

  it("prints a stored failed turn from history as a failure, and the last one can put its question back in the box", async () => {
    const asked = "2026-11-27 18:19:24.009659+00:00";
    const detail = buildThreadDetail({ id: 9288, title: "CS 341 sections" });
    server.use(
      http.get("*/api/chat/threads/9288", () =>
        HttpResponse.json({
          ...detail,
          messages: [
            ...detail.messages,
            { id: 92001, role: "user", content: "Which lab fits?", tool_calls: [], created_at: asked, status: "timeout" },
            { id: 92002, role: "assistant", content: "Sorry, this took too long to answer, so I stopped.", tool_calls: [], created_at: asked, status: "timeout" },
          ],
        }),
      ),
    );
    const { user } = await openChat("/app/chat/9288");
    expect(await conversation().findByText("Which lab fits?")).toBeVisible();
    expect(conversation().getByText(TIMEOUT_LINE)).toBeVisible();
    expect(conversation().queryByText(SERVER_APOLOGY)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(conversation().getByRole("button", { name: "Ask again" }));
    expect(box()).toHaveValue("Which lab fits?");
  });

  it("adds no note under the server’s own step-limit sentence, which already says it stopped", async () => {
    const asked = "2026-11-27 18:19:24.009659+00:00";
    const stopped = "This question needed more lookups than one answer may use, so I stopped before finishing. Please ask about one course or one requirement at a time.";
    const detail = buildThreadDetail({ id: 9288, title: "CS 341 sections" });
    server.use(
      http.get("*/api/chat/threads/9288", () =>
        HttpResponse.json({
          ...detail,
          messages: [
            ...detail.messages,
            { id: 92001, role: "user", content: "Compare every course", tool_calls: [], created_at: asked, status: "step_limit" },
            { id: 92002, role: "assistant", content: stopped, tool_calls: [], created_at: asked, status: "step_limit" },
          ],
        }),
      ),
    );
    await openChat("/app/chat/9288");
    expect(await conversation().findByText(/needed more lookups than one answer may use/)).toBeVisible();
    expect(conversation().queryByText(/may be incomplete/)).not.toBeInTheDocument();
  });
});

/**
 * The server stored the turn, but a backend change reached its answer and the thread alike, so
 * neither can be read: the message was sent, and is never shown as failed or put back in the box.
 */
describe("a sent message whose reply cannot be read", () => {
  it("says it was sent, with no Retry, no alert and an empty box", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let sent = false;
    server.use(
      http.post("*/api/chat/message", () => {
        sent = true;
        return HttpResponse.json({ thread_id: 9288, message_id: 99002, ai_response: "Stored.", status: "ok", tool_calls: "drifted" });
      }),
      // Before the send the thread reads as usual (the demo backend answers); after it, drifted.
      http.get("*/api/chat/threads/9288", () => (sent ? HttpResponse.json({ id: 9288, title: "CS 341 sections", messages: "drifted" }) : undefined)),
    );
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Which tutorial fits?{Enter}");

    const note = await screen.findByText("Your message was sent, but the advisor’s reply couldn’t be shown here.");
    expect(note.closest("[role=status]")).not.toBeNull();
    expect(screen.getByText("It is saved with the conversation. If the advisor couldn’t answer it, it didn’t count toward this chat’s 15 messages, so you can ask again.")).toBeVisible();
    expect(box()).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

describe("a reload while waiting (CH-18, BUG-32)", () => {
  const pending = (startedAt: number) => ({
    threadId: 9288,
    newChat: null,
    text: "Which tutorial fits?",
    attachmentNames: [],
    startedAt,
    afterMessageId: 48234,
  });

  it("shows the question as waiting, and the answer once the server has it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    store("pending-send", { pending: pending(Date.now() - 3_000) });
    const { backend } = await openChat("/app/chat/9288");
    expect(await conversation().findByText("Which tutorial fits?")).toBeVisible();
    expect(conversation().getByText("Waiting for a reply")).toBeVisible();
    const db = backend.db();
    db.account.messages.push(
      { id: 90001, threadId: 9288, role: "user", content: "Which tutorial fits?", toolCalls: [], createdAt: db.nowMicros(), status: "ok" },
      { id: 90002, threadId: 9288, role: "assistant", content: "The second tutorial fits.", toolCalls: [], createdAt: db.nowMicros() + 1, status: "ok" },
    );
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await conversation().findByText("The second tutorial fits.")).toBeVisible();
    expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument();
    expect(conversation().getAllByText("Which tutorial fits?")).toHaveLength(1);
  });

  it("settles the question as failed, back in its box with Retry, when the server stored it unanswered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    store("pending-send", { pending: pending(Date.now() - 3_000) });
    const { backend } = await openChat("/app/chat/9288");
    expect(await conversation().findByText("Waiting for a reply")).toBeVisible();
    const db = backend.db();
    db.account.messages.push(
      { id: 90001, threadId: 9288, role: "user", content: "Which tutorial fits?", toolCalls: [], createdAt: db.nowMicros(), status: "error" },
      { id: 90002, threadId: 9288, role: "assistant", content: "I’m sorry, I encountered an error.", toolCalls: [], createdAt: db.nowMicros() + 1, status: "error" },
    );
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    const row = await screen.findByRole("alert");
    expect(row).toHaveTextContent("The advisor couldn’t answer that one.");
    expect(within(row).getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(box()).toHaveValue("Which tutorial fits?");
    expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument();
    expect(conversation().queryByText("Which tutorial fits?", { ignore: "script, style, textarea" })).not.toBeInTheDocument();
    expect(conversation().queryByText(/encountered an error/)).not.toBeInTheDocument();
  });

  it("keeps the question waiting when leaving the page cuts its request, and settles it if the page stays after all", async () => {
    const held = gate();
    let served = false;
    server.use(
      http.post("*/api/chat/message", async () => {
        await held.promise;
        served = true;
        return HttpResponse.error();
      }),
    );
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Which tutorial fits?{Enter}");
    await conversation().findByText("Waiting for a reply");
    window.dispatchEvent(new Event("beforeunload"));
    held.open();
    await waitFor(() => expect(served).toBe(true));
    await act(() => new Promise((resolve) => setTimeout(resolve, STILL_HERE_MS / 2)));
    expect(JSON.parse(window.localStorage.getItem(storageKey("pending-send")) ?? "null")).toMatchObject({
      state: { pending: { threadId: 9288, text: "Which tutorial fits?" } },
    });
    expect(box()).toHaveValue("");
    expect(screen.queryByText("The advisor couldn’t answer that one.")).not.toBeInTheDocument();

    // The page did not go (a mailto: link starts a leave too): the failure is said after all.
    expect(await screen.findByText("The advisor couldn’t answer that one.", {}, { timeout: STILL_HERE_MS * 3 })).toBeVisible();
    expect(box()).toHaveValue("Which tutorial fits?");
    expect(JSON.parse(window.localStorage.getItem(storageKey("pending-send")) ?? "null")).toMatchObject({ state: { pending: null } });
  });

  /** When the thread was fetched, on the fake clock: the page's load, then each check. */
  function recordThreadChecks(): number[] {
    const fetched: number[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method === "GET" && new URL(request.url).pathname === "/api/chat/threads/9288") fetched.push(Date.now());
    });
    return fetched;
  }
  const noAnswer = "No answer came for that question while the page reloaded.";

  it("keeps waiting through the checks at 5, 15 and 30 seconds, then offers Retry with the question back in the box", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetched = recordThreadChecks();
    store("pending-send", { pending: pending(Date.now() - 1_000) });
    await openChat("/app/chat/9288");
    await conversation().findByText("Waiting for a reply");
    await waitFor(() => expect(fetched).toHaveLength(1));
    // The checks are timed from when the page found the question; the first, 5 s on, says when that was.
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(fetched).toHaveLength(2));
    const found = (fetched[1] ?? 0) - 5_000;

    await act(() => vi.advanceTimersByTimeAsync(found + 28_500 - Date.now()));
    expect(fetched).toHaveLength(3);
    expect(conversation().getByText("Waiting for a reply")).toBeVisible();
    expect(screen.queryByText(noAnswer)).not.toBeInTheDocument();
    expect(box()).toHaveValue("");

    await act(() => vi.advanceTimersByTimeAsync(found + 30_000 - Date.now()));
    expect(await screen.findByText(noAnswer)).toBeVisible();
    expect(fetched).toHaveLength(4);
    expect(box()).toHaveValue("Which tutorial fits?");
    expect(conversation().getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("checks a question older than the AI time budget once, and offers Retry at once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetched = recordThreadChecks();
    store("pending-send", { pending: pending(Date.now() - TIMEOUT_BUDGET_MS.ai - 1_000) });
    await openChat("/app/chat/9288");
    expect(await screen.findByText(noAnswer)).toBeVisible();
    expect(box()).toHaveValue("Which tutorial fits?");
    const checked = fetched.length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(fetched).toHaveLength(checked);
  });

  /** The demo backend gets the question and its answer, as the server would have saved them. */
  function answerInThread(db: ReturnType<Awaited<ReturnType<typeof openChat>>["backend"]["db"]>) {
    db.account.messages.push(
      { id: 90001, threadId: 9288, role: "user", content: "Which tutorial fits?", toolCalls: [], createdAt: db.nowMicros(), status: "ok" },
      { id: 90002, threadId: 9288, role: "assistant", content: "The second tutorial fits.", toolCalls: [], createdAt: db.nowMicros() + 1, status: "ok" },
    );
  }

  /** The answer is on screen, nothing says it failed, the box is empty and the question is no longer stored. */
  async function expectAnswered() {
    expect(await conversation().findByText("The second tutorial fits.")).toBeVisible();
    expect(screen.queryByText(noAnswer)).not.toBeInTheDocument();
    expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument();
    expect(box()).toHaveValue("");
    expect(JSON.parse(window.localStorage.getItem(storageKey("pending-send")) ?? "null")).toMatchObject({ state: { pending: null } });
  }

  it("shows the answer the server already has when a question older than the time budget is checked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const loading = gate();
    server.use(
      http.get("*/api/chat/threads/9288", async () => {
        await loading.promise;
        return undefined;
      }),
    );
    store("pending-send", { pending: pending(Date.now() - TIMEOUT_BUDGET_MS.ai - 1_000) });
    const { backend } = await openChat("/app/chat/9288");
    answerInThread(backend.db());
    loading.open();
    await expectAnswered();
  });

  it("shows the answer that arrives by the last check, with no Retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetched = recordThreadChecks();
    store("pending-send", { pending: pending(Date.now() - 1_000) });
    const { backend } = await openChat("/app/chat/9288");
    await conversation().findByText("Waiting for a reply");
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(fetched).toHaveLength(2));
    const found = (fetched[1] ?? 0) - 5_000;
    await act(() => vi.advanceTimersByTimeAsync(found + 28_500 - Date.now()));
    expect(fetched).toHaveLength(3);

    answerInThread(backend.db());
    await act(() => vi.advanceTimersByTimeAsync(found + 30_000 - Date.now()));
    await waitFor(() => expect(fetched).toHaveLength(4));
    await expectAnswered();
  });

  it("puts back a new chat’s question that never went, with Send again", async () => {
    const requests = recordChatRequests();
    store("pending-send", { pending: { ...pending(Date.now() - 1_000), threadId: null, newChat: 3, afterMessageId: null } });
    const { user } = await openChat("/app/chat", { scenario: "empty" });
    expect(await screen.findByText("Your last message didn’t go: the page reloaded first.")).toBeVisible();
    expect(heading()).toHaveTextContent("New chat");
    expect(box()).toHaveValue("Which tutorial fits?");
    expect(requests).not.toContain("POST /api/chat/message");

    await user.click(conversation().getByRole("button", { name: "Send again" }));
    expect(await conversation().findByText("Which tutorial fits?")).toBeVisible();
    expect(screen.queryByText("Your last message didn’t go: the page reloaded first.")).not.toBeInTheDocument();
    await waitFor(() => expect(requests.filter((request) => request === "POST /api/chat/message")).toHaveLength(1));
    expect(requests).toContain("POST /api/chat/threads");
  });
});

describe("failures (CH-19 to CH-25, CH-47)", () => {
  const replyWith = (response: () => Response) => server.use(http.post("*/api/chat/message", response));

  it("shows the server’s sentence for a full thread and starts a new chat with the message (CH-19, CH-24)", async () => {
    replyWith(() =>
      HttpResponse.json(
        { detail: { error: "thread_message_limit", message: "This conversation has reached its 15-message limit. Please start a new chat to continue." } },
        { status: 429 },
      ),
    );
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "One more question{Enter}");
    expect(await screen.findByText("This conversation has reached its 15-message limit. Please start a new chat to continue.")).toBeVisible();
    expect(screen.getByText("Your message is kept for the new chat.")).toBeVisible();
    expect(screen.queryByText("You’re sending messages too quickly. Please wait a moment.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start a new chat" }));
    await waitFor(() => expect(heading()).toHaveTextContent("New chat"));
    expect(box()).toHaveValue("One more question");
  });

  it("offers the chat list for the 30-chat limit, and the address for the budget (CH-19)", async () => {
    replyWith(() =>
      HttpResponse.json(
        { detail: { error: "thread_count_limit", message: "You’ve reached the 30-conversation limit. Delete an old conversation to start a new one." } },
        { status: 429 },
      ),
    );
    server.use(
      http.post("*/api/chat/threads", () =>
        HttpResponse.json(
          { detail: { error: "thread_count_limit", message: "You’ve reached the 30-conversation limit. Delete an old conversation to start a new one." } },
          { status: 429 },
        ),
      ),
    );
    const { user } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "Hello{Enter}");
    expect(await screen.findByText("You’ve reached the 30-conversation limit. Delete an old conversation to start a new one.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open chats" }));
    expect(await screen.findByRole("dialog", { name: /Chats/ })).toBeVisible();
  });

  it("locks the box everywhere once the $5.00 budget is spent (CH-19)", async () => {
    replyWith(() =>
      HttpResponse.json(
        { detail: { error: "ai_spending_limit", message: "You’ve reached the $5.00 AI usage limit. Contact meet@goodbyequest.com to get your limit increased." } },
        { status: 429 },
      ),
    );
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "One more{Enter}");
    expect(await screen.findByText(/You’ve reached the \$5\.00 AI usage limit\. Courses, schedules and the watchlist still work\./)).toBeVisible();
    expect(screen.getByRole("link", { name: "Email meet@goodbyequest.com" })).toHaveAttribute("href", expect.stringMatching(/^mailto:meet@goodbyequest\.com/));
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  });

  it("says a real rate limit is a rate limit (CH-20)", async () => {
    replyWith(() => HttpResponse.json({ detail: "Rate limit exceeded. Max 15 requests per 60s for chat." }, { status: 429, headers: { "Retry-After": "20" } }));
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Quick one{Enter}");
    expect(await screen.findByText("You’re sending messages too quickly. Please wait a moment.")).toBeVisible();
  });

  it("shows any other failure as a row with Retry and puts the message back, never as an answer (CH-22, CH-23)", async () => {
    let fail = true;
    server.use(
      http.post("*/api/chat/message", () => (fail ? new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } }) : undefined)),
    );
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Is CS 341 hard?{Enter}");
    const row = await screen.findByRole("alert");
    expect(row).toHaveTextContent("The advisor couldn’t answer that one.");
    expect(row).toHaveTextContent("Your message is back in the box below.");
    expect(box()).toHaveValue("Is CS 341 hard?");
    expect(conversation().getAllByText(/^Advisor/)).toHaveLength(2);

    fail = false;
    await user.click(within(row).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(conversation().getAllByText(/^Advisor/)).toHaveLength(3));
    expect(screen.queryByText("The advisor couldn’t answer that one.")).not.toBeInTheDocument();
    expect(box()).toHaveValue("");
  });

  it("reuses a new chat’s thread when its first message is sent again (BUG-35)", async () => {
    let fail = true;
    server.use(http.post("*/api/chat/message", () => (fail ? HttpResponse.error() : undefined)));
    const requests = recordChatRequests();
    const { user } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "Hello there{Enter}");
    await screen.findByText("The advisor couldn’t answer that one.");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await conversation().findByRole("list", { name: "What the advisor looked up" });
    expect(requests.filter((request) => request === "POST /api/chat/threads")).toHaveLength(1);
  });

  it("shows the warm-up reply as a notice with Send again, twice without clashing (CH-25, CH-47)", async () => {
    const errors = vi.spyOn(console, "error");
    const { user } = await openChat("/app/chat/9288", { scenario: "warming-up" });
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Hello?{Enter}");
    expect(await screen.findByText("The advisor is warming up after a restart. This usually takes 10 to 20 seconds.")).toBeVisible();
    expect(box()).toHaveValue("Hello?");
    await user.click(screen.getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(box()).toHaveValue("Hello?"));
    expect(screen.getAllByText("The advisor is warming up after a restart. This usually takes 10 to 20 seconds.")).toHaveLength(1);
    expect(conversation().getAllByText(/^Advisor/)).toHaveLength(2);
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    errors.mockRestore();
  });

  it("checks the thread for a late answer after a timeout and shows it instead of an error (CH-21)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(http.post("*/api/chat/message", () => new Promise<Response>(() => undefined)));
    const { user, backend } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "A slow question{Enter}");
    await conversation().findByText("Waiting for a reply");
    const db = backend.db();
    db.account.messages.push(
      { id: 91001, threadId: 9288, role: "user", content: "A slow question", toolCalls: [], createdAt: db.nowMicros(), status: "ok" },
      { id: 91002, threadId: 9288, role: "assistant", content: "The late answer.", toolCalls: [], createdAt: db.nowMicros() + 1, status: "ok" },
    );
    await act(() => vi.advanceTimersByTimeAsync(71_000));
    expect(await conversation().findByText("The late answer.")).toBeVisible();
    expect(screen.queryByText(/timed out/)).not.toBeInTheDocument();
    expect(box()).toHaveValue("");
  });

  it("says a timeout with no late answer timed out, and offers Retry (CH-21)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(http.post("*/api/chat/message", () => new Promise<Response>(() => undefined)));
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "A slow question{Enter}");
    await conversation().findByText("Waiting for a reply");
    await act(() => vi.advanceTimersByTimeAsync(71_000));
    expect(await screen.findByText("That query was a bit complex and timed out. Try breaking it into smaller questions.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(box()).toHaveValue("A slow question");
  });

  it("moves to a new chat when the thread was deleted elsewhere, keeping the message (CH-30)", async () => {
    const { user, backend } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const db = backend.db();
    db.account.threads = db.account.threads.filter((thread) => thread.id !== 9288);
    await user.type(box(), "Still there?{Enter}");
    expect(await screen.findByText("That chat isn’t here any more, so this is a new one.")).toBeVisible();
    expect(heading()).toHaveTextContent("New chat");
    expect(box()).toHaveValue("Still there?");
  });
  it("leaves the student in the chat they opened when one they left turns out to be gone (CH-30)", async () => {
    const replying = gate();
    server.use(
      http.post("*/api/chat/message", async () => {
        await replying.promise;
        return HttpResponse.json({ detail: "Thread not found" }, { status: 404 });
      }),
    );
    const { user, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Still there?{Enter}");
    await conversation().findByText("Waiting for a reply");
    await user.click(railChats().getByRole("link", { name: /easy humanities/ }));
    await screen.findByRole("heading", { level: 2, name: /easy humanities/ });
    const visited: string[] = [];
    router.subscribe((state) => visited.push(state.location.pathname));

    replying.open();
    await waitFor(() => expect(screen.queryByText(/a reply in another chat/)).not.toBeInTheDocument());
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(visited).toEqual([]);
    expect(router.state.location.pathname).toBe("/app/chat/9254");
    expect(screen.getByRole("heading", { level: 2, name: /easy humanities/ })).toBeVisible();
    expect(screen.queryByText("That chat isn’t here any more, so this is a new one.")).not.toBeInTheDocument();
    expect(box()).toHaveValue("");
    // The chat open last is still the one on screen.
    await act(() => router.navigate("/app/chat"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9254"));
  });
});

describe("messages left and a locked thread (CH-24)", () => {
  it("counts the messages left in the head, as a warning from five", async () => {
    await openChat("/app/chat/9288");
    expect(await screen.findByText(/of 15 messages left/)).toHaveTextContent("13 of 15 messages left");
  });

  it("shows a full thread read-only, with Start a new chat", async () => {
    const { user } = await openChat("/app/chat", { scenario: "ai-limit" });
    await user.click(await railChats().findByRole("button", { name: /All chats/ }));
    await user.click(await within(screen.getByRole("dialog")).findByRole("link", { name: /Comparing CS 341 sections/ }));
    expect(await screen.findByText("This thread has reached 15 messages. You can still read it.")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
    expect(screen.getByText(/of 15 messages left/)).toHaveTextContent("0 of 15 messages left");
    await user.click(screen.getByRole("button", { name: "Start a new chat" }));
    await waitFor(() => expect(heading()).toHaveTextContent("New chat"));
  });

  it("warns when one message is left", async () => {
    const { user } = await openChat("/app/chat", { scenario: "ai-limit" });
    await user.click(await railChats().findByRole("button", { name: /All chats/ }));
    await user.click(await within(screen.getByRole("dialog")).findByRole("link", { name: /Planning my 3A term/ }));
    const left = await screen.findByText(/of 15 messages left/);
    await waitFor(() => expect(left).toHaveTextContent("1 of 15 messages left"));
    expect(left.closest("[data-tone]")).toHaveAttribute("data-tone", "nearlyFull");
  });
});

describe("the chat list (CH-26 to CH-29, CH-31, CH-32)", () => {
  it("lists recent chats in the rail with the open one marked, and every chat behind All chats (CH-26, CH-27)", async () => {
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    expect(railChats().getByRole("link", { name: /CS 341 next term/ })).toHaveAttribute("aria-current", "page");
    expect(railChats().getByRole("link", { name: "Chat from 17 Nov" })).toBeVisible();
    await user.click(railChats().getByRole("button", { name: "All chats · 3 of 30" }));
    const dialog = await screen.findByRole("dialog", { name: /Chats/ });
    expect(within(dialog).getAllByRole("link")).toHaveLength(3);
    expect(within(dialog).getByText(/chats\. Delete old ones anytime\./)).toHaveTextContent("3 of 30 chats. Delete old ones anytime.");

    const search = within(dialog).getByRole("searchbox", { name: "Search chat titles" });
    await user.type(search, "HUMANITIES");
    expect(within(dialog).getAllByRole("link")).toHaveLength(1);
    await user.clear(search);
    await user.type(search, "cs 350");
    expect(within(dialog).getByText("No chats match “cs 350”.")).toBeVisible();
    expect(within(dialog).getByText("Search looks at chat titles only.")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Clear search" }));
    expect(within(dialog).getAllByRole("link")).toHaveLength(3);
  });

  it("says the list is loading, and that it failed with Retry, never that there are no chats (CH-27, BUG-11)", async () => {
    let fail = true;
    const held = gate();
    server.use(
      http.get("*/api/chat/threads", async () => {
        await held.promise;
        return fail ? new HttpResponse("Internal Server Error", { status: 500 }) : undefined;
      }),
    );
    const { user } = await openChat("/app/chat/9288");
    expect(await railChats().findByText("Loading chats…")).toBeVisible();
    held.open();
    expect(await railChats().findByText("Couldn’t load your chats.")).toBeVisible();
    expect(railChats().getByText("The open chat still works.")).toBeVisible();
    expect(railChats().queryByText("No recent chats")).not.toBeInTheDocument();
    fail = false;
    await user.click(railChats().getByRole("button", { name: "Retry" }));
    expect(await railChats().findByRole("link", { name: /CS 341 next term/ })).toBeVisible();
  });

  it("keeps the list’s failure in the rail with Retry busy until the retry answers, never the loader in its place (CH-27, lead ruling 13g)", async () => {
    // Every load fails (the rail and the page both read the list) until the student presses Retry.
    let fail = true;
    const held = gate();
    server.use(
      http.get("*/api/chat/threads", async () => {
        if (fail) return new HttpResponse("Internal Server Error", { status: 500 });
        await held.promise;
        return undefined;
      }),
    );
    const { user } = await openChat("/app/chat/9288");
    const failure = await railChats().findByText("Couldn’t load your chats.");
    fail = false;
    await user.click(railChats().getByRole("button", { name: "Retry" }));
    const busy = railChats().getByRole("button", { name: "Retry" });
    await waitFor(() => expect(busy).toHaveAttribute("aria-busy", "true"));
    expect(busy).toBeDisabled();
    expect(failure).toBeVisible();
    expect(railChats().queryByText("Loading chats…")).not.toBeInTheDocument();
    held.open();
    expect(await railChats().findByRole("link", { name: /CS 341 next term/ })).toBeVisible();
  });

  it("keeps a thread’s failure with Retry busy until the retry answers (CH-28, lead ruling 13g)", async () => {
    const retry = failThenHold("*/api/chat/threads/9288");
    const { user } = await openChat("/app/chat/9288");
    const failure = await screen.findByText(/Failed to load chat history\./);
    await user.click(conversation().getByRole("button", { name: "Retry" }));
    const busy = conversation().getByRole("button", { name: "Retry" });
    await waitFor(() => expect(busy).toHaveAttribute("aria-busy", "true"));
    expect(busy).toBeDisabled();
    expect(failure).toBeVisible();
    retry.release();
    expect(await conversation().findByText(/Which lecture sections still have space\?/)).toBeVisible();
  });

  it("shows a loading conversation, then an empty thread as empty, never the previous one (CH-29, BUG-33)", async () => {
    const { router, backend } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const db = backend.db();
    const now = db.nowMicros();
    db.account.threads.push({ id: 9400, type: "chat", title: "Empty one", scheduleId: null, isLocked: false, createdAt: now, updatedAt: now + 10_000_000_000 });
    const held = gate();
    server.use(
      http.get("*/api/chat/threads/9400", async () => {
        await held.promise;
        return undefined;
      }),
    );
    await act(() => router.navigate("/app/chat/9400"));
    expect(await screen.findByText("Loading this conversation…")).toBeVisible();
    expect(conversation().queryByText(/Which lecture sections/)).not.toBeInTheDocument();
    held.open();
    expect(await screen.findByText("No messages in this chat yet. Ask something below.")).toBeVisible();
  });

  it("says when a thread did not load, with Retry (CH-28)", async () => {
    let fail = true;
    server.use(http.get("*/api/chat/threads/9288", () => (fail ? new HttpResponse("Internal Server Error", { status: 500 }) : undefined)));
    const { user } = await openChat("/app/chat/9288");
    expect(await screen.findByText(/Failed to load chat history\./)).toBeVisible();
    fail = false;
    await user.click(conversation().getByRole("button", { name: "Retry" }));
    expect(await conversation().findByText(/Which lecture sections still have space\?/)).toBeVisible();
  });

  it("deletes the open chat after asking, then starts a new one (CH-31, CH-32)", async () => {
    const { user, backend, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.click(screen.getByRole("button", { name: "Delete chat" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete “I need to take CS 341 next term. Which l…”?" });
    await user.click(within(confirm).getByRole("button", { name: "Keep chat" }));
    expect(backend.db().thread(9288)).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Delete chat" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete chat" }));
    expect(await screen.findByText("Chat deleted")).toBeVisible();
    expect(backend.db().thread(9288)).toBeUndefined();
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat"));
    // The location changes before React shows the new chat (navigations run in a transition).
    await waitFor(() => expect(heading()).toHaveTextContent("New chat"));
    await waitFor(() => expect(railChats().queryByRole("link", { name: /CS 341 next term/ })).not.toBeInTheDocument());
  });

  it("offers no Delete chat for the chat a reply is on its way to, in the head or its row, until the answer lands (CH-31)", async () => {
    const replying = holdReplies();
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Is CS 341 hard?{Enter}");
    await conversation().findByText("Waiting for a reply");
    expect(screen.queryByRole("button", { name: "Delete chat" })).not.toBeInTheDocument();

    await user.click(railChats().getByRole("button", { name: /All chats/ }));
    const dialog = await screen.findByRole("dialog", { name: /Chats/ });
    expect(within(dialog).getByRole("link", { name: /CS 341 next term/ })).toHaveTextContent("Waiting for a reply");
    expect(within(dialog).queryByRole("button", { name: /^Delete chat: I need to take CS 341/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /^Delete chat: What are some easy humanities/ })).toBeVisible();

    replying.open();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /^Delete chat: I need to take CS 341/ })).toBeVisible());
    expect(within(dialog).getByRole("link", { name: /CS 341 next term/ })).not.toHaveTextContent("Waiting for a reply");
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("button", { name: "Delete chat" })).toBeVisible();
  });

  it("deletes another chat from its row, and keeps it when deleting fails (CH-31)", async () => {
    let fail = true;
    server.use(http.delete("*/api/chat/threads/9254", () => (fail ? new HttpResponse("Internal Server Error", { status: 500 }) : undefined)));
    const { user, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.click(railChats().getByRole("button", { name: /All chats/ }));
    const dialog = await screen.findByRole("dialog", { name: /Chats/ });
    await user.click(within(dialog).getByRole("button", { name: /Delete chat: What are some easy humanities/ }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete chat" }));
    expect(await screen.findByText(/Failed to delete chat\./)).toBeVisible();
    expect(screen.getByRole("alertdialog")).toBeVisible();
    fail = false;
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete chat" }));
    expect(await screen.findByText("Chat deleted")).toBeVisible();
    await waitFor(() => expect(within(screen.getByRole("dialog", { name: /Chats/ })).getAllByRole("link")).toHaveLength(2));
    expect(router.state.location.pathname).toBe("/app/chat/9288");
  });
});

describe("an account signed in while a message is on its way (G-15, map D5)", () => {
  const OTHER = "someone-else";
  const stored = (name: string) => window.localStorage.getItem(`gq:${OTHER}:${name}`);

  /** Every send has finished, and so has whatever the page does when one finishes. */
  async function sendsFinished(queryClient: QueryClient) {
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }

  it("writes nothing of a late answer into the other account’s stores", async () => {
    const othersChat = JSON.stringify({ version: 1, state: { lastOpen: "new", drafts: { new: "Someone else’s question" } } });
    window.localStorage.setItem(`gq:${OTHER}:chat-ui`, othersChat);
    const creating = gate();
    server.use(
      http.post("*/api/chat/threads", async () => {
        await creating.promise;
        return undefined;
      }),
    );
    const { user, backend, queryClient } = await openChat("/app/chat", { scenario: "empty" });
    await user.type(box(), "What is CS 341?{Enter}");
    expect(await conversation().findByText("What is CS 341?")).toBeVisible();

    act(() => setStoreUser(OTHER));
    creating.open();
    await waitFor(() => expect(backend.db().account.messages.some((message) => message.role === "assistant")).toBe(true));
    await sendsFinished(queryClient);

    expect(stored("chat-ui")).toBe(othersChat);
    expect(stored("message-overlays")).toBeNull();
    expect(stored("pending-send")).toBeNull();
  });

  it("writes nothing into the other account’s stores when a reloaded question’s check ends after the switch", async () => {
    const othersChat = JSON.stringify({ version: 1, state: { lastOpen: 9288, drafts: {} } });
    window.localStorage.setItem(`gq:${OTHER}:chat-ui`, othersChat);
    const checking = gate();
    server.use(
      http.get("*/api/chat/threads/9288", async () => {
        await checking.promise;
        return undefined;
      }),
    );
    const startedAt = Date.now() - TIMEOUT_BUDGET_MS.ai - 1_000;
    store("pending-send", { pending: { threadId: 9288, newChat: null, text: "Which tutorial fits?", attachmentNames: [], startedAt, afterMessageId: 48234 } });
    const { queryClient } = await openChat("/app/chat/9288");

    act(() => setStoreUser(OTHER));
    checking.open();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(stored("chat-ui")).toBe(othersChat);
    expect(stored("pending-send")).toBeNull();
  });

  it("lets the student send again once back, when the reply settled while the stores were another account’s", async () => {
    const replying = holdReplies();
    const requests = recordChatRequests();
    const { user, queryClient } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Is CS 341 hard?{Enter}");
    await conversation().findByText("Waiting for a reply");

    act(() => setStoreUser(OTHER));
    replying.open();
    await sendsFinished(queryClient);
    // The same student again ("Sign in again" after an expired session keeps their stores).
    act(() => setStoreUser(DEMO_USER.id));

    // The stored question is checked against the thread, which has its answer by now.
    await waitFor(() => expect(conversation().queryByText("Waiting for a reply")).not.toBeInTheDocument());
    await user.type(box(), "And CS 350?");
    const send = screen.getByRole("button", { name: "Send" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(requests.filter((request) => request === "POST /api/chat/message")).toHaveLength(2));
    expect(await conversation().findByText("And CS 350?")).toBeVisible();
  });

  it("puts a failed message back only in its own account’s box", async () => {
    const replying = gate();
    server.use(
      http.post("*/api/chat/message", async () => {
        await replying.promise;
        return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }),
    );
    const { user, queryClient } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Is CS 341 hard?{Enter}");
    await conversation().findByText("Waiting for a reply");

    act(() => setStoreUser(OTHER));
    replying.open();
    await sendsFinished(queryClient);

    expect(stored("chat-ui") ?? "").not.toContain("Is CS 341 hard?");
    expect(stored("pending-send")).toBeNull();
    expect(screen.queryByText("The advisor couldn’t answer that one.")).not.toBeInTheDocument();
  });
});

describe("drafts (CH-44, CH-45)", () => {
  it("keeps a draft per conversation, across pages and a reload", async () => {
    const { user, router, unmount } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "About CS 341");
    await user.click(railChats().getByRole("link", { name: /easy humanities/ }));
    await screen.findByRole("heading", { level: 2, name: /easy humanities/ });
    expect(box()).toHaveValue("");
    await user.type(box(), "About electives");
    await act(() => router.navigate("/app/courses"));
    await act(() => router.navigate("/app/chat/9288"));
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    expect(box()).toHaveValue("About CS 341");
    unmount();

    await openChat("/app/chat/9254");
    await screen.findByRole("heading", { level: 2, name: /easy humanities/ });
    expect(box()).toHaveValue("About electives");
  });

  it("keeps queued files with their conversation, also a failed message’s files when another is open", async () => {
    const replying = gate();
    server.use(
      http.post("*/api/chat/message", async () => {
        await replying.promise;
        return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }),
    );
    const queued = () => screen.queryByRole("group", { name: "Attached files" });
    const { user, container } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("The composer has no file input.");
    await user.upload(input, [fakeFile("audit.pdf", "application/pdf")]);
    // Map 7.1 X2: what the server keeps of a file is said before it is sent.
    expect(
      screen.getByText("PDFs are read from the start, about the first 10 pages. Text from PDFs is kept with the chat until you delete it."),
    ).toBeVisible();
    await user.click(railChats().getByRole("link", { name: /easy humanities/ }));
    await screen.findByRole("heading", { level: 2, name: /easy humanities/ });
    expect(queued()).not.toBeInTheDocument();
    await user.upload(input, [fakeFile("electives.pdf", "application/pdf")]);

    await user.click(railChats().getByRole("link", { name: /CS 341 next term/ }));
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    expect(queued()).toHaveTextContent("audit.pdf");
    expect(queued()).not.toHaveTextContent("electives.pdf");
    await user.type(box(), "About my audit{Enter}");
    await conversation().findByText("Waiting for a reply");
    expect(queued()).not.toBeInTheDocument();

    await user.click(railChats().getByRole("link", { name: /easy humanities/ }));
    await screen.findByRole("heading", { level: 2, name: /easy humanities/ });
    replying.open();
    await waitFor(() => expect(screen.queryByText(/a reply in another chat/)).not.toBeInTheDocument());
    expect(queued()).toHaveTextContent("electives.pdf");
    expect(queued()).not.toHaveTextContent("audit.pdf");

    await user.click(railChats().getByRole("link", { name: /CS 341 next term/ }));
    expect(await screen.findByText("The advisor couldn’t answer that one.")).toBeVisible();
    expect(box()).toHaveValue("About my audit");
    expect(queued()).toHaveTextContent("audit.pdf");
    expect(queued()).not.toHaveTextContent("electives.pdf");
  });
});

describe("answers kept by this browser (CH-36, CH-37, CH-41, CH-42, CH-46)", () => {
  it("keeps the chips and the proposal card of an answer, and the lookups come back from the server (CH-41, CH-42)", async () => {
    const { user, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Add ECON 101 to my schedule{Enter}");
    expect(await conversation().findByRole("group", { name: /Proposed changes/ })).toBeVisible();
    await act(() => router.navigate("/app/courses"));
    await act(() => router.navigate("/app/chat/9288"));
    expect(await conversation().findByRole("group", { name: /Proposed changes/ })).toBeVisible();
    expect(conversation().getByRole("link", { name: "ECON 101" })).toBeVisible();
    expect(conversation().getAllByRole("list", { name: "What the advisor looked up" }).length).toBeGreaterThan(1);
  });

  it("previews a course on keyboard focus and opens it inside the app (CH-36, CH-37)", async () => {
    const { user, router } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Tell me about ECON 101{Enter}");
    const chip = await conversation().findByRole("link", { name: "ECON 101" });
    act(() => chip.focus());
    const preview = await screen.findByRole("article", { name: /^ECON 101/ });
    const float = () => preview.closest("[data-state]");
    expect(float()).toHaveAttribute("data-state", "open");
    expect(within(preview).getByRole("link", { name: /View details/ })).toHaveAttribute("href", "/app/courses/ECON%20101");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(float()).toHaveAttribute("data-state", "closed"));
    await user.click(chip);
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses/ECON%20101"));
  });

  it("applies a proposal and says so once (CH-46)", async () => {
    const { user } = await openChat("/app/chat/9288");
    await screen.findByRole("heading", { level: 2, name: /CS 341/ });
    await user.type(box(), "Add ECON 101 to my schedule{Enter}");
    const card = await conversation().findByRole("group", { name: /Proposed changes/ });
    await user.click(await within(card).findByRole("button", { name: /^Apply/ }));
    expect(await screen.findByText(/^Applied \d changes? to .+/)).toBeVisible();
  });
});
