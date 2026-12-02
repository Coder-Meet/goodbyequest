import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { limits } from "@/content/limits";
import { ConversationSkeleton } from "../messages/ConversationSkeleton";
import { AdvisorReply, StudentTurn } from "../messages/Turns";
import { AiFailureRow, ErrorRow, failureWords, StoppedEarlyNote, UnansweredTurnRow, UnreadReplyNote, WarmUpRow } from "./ErrorRow";
import { LimitNotice, LimitRow, MessagesLeft } from "./LimitNotice";
import { formatElapsed, WaitingIndicator } from "./WaitingIndicator";

afterEach(() => {
  vi.useRealTimers();
});

describe("WaitingIndicator (CH-16)", () => {
  it("counts the wait up once a second, honestly, with no scripted steps", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 10, 0, 0));
    render(<WaitingIndicator since={Date.now() - 14_000} label="Waiting for a reply" />);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for a reply");
    expect(screen.getByText("0:14")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(47_000);
    });
    expect(screen.getByText("1:01")).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent("1:01");
  });

  it("prints minutes and seconds, and hours when it comes to that", () => {
    expect([formatElapsed(0), formatElapsed(9.7), formatElapsed(725), formatElapsed(3729), formatElapsed(-4)]).toEqual(["0:00", "0:09", "12:05", "1:02:09", "0:00"]);
  });
});

describe("ErrorRow and its wordings (CH-20 to CH-23, CH-25, AI-18, AI-19)", () => {
  it("draws an error with its sentence, what still holds and Retry, announced at once", async () => {
    const onRetry = vi.fn();
    render(<ErrorRow message="The advisor couldn’t answer that one." detail="Your message is back in the box below." action={{ label: "Retry", icon: "retry", onClick: onRetry }} />);
    const row = screen.getByRole("alert");
    expect(row).toHaveTextContent("The advisor couldn’t answer that one.");
    expect(row).toHaveTextContent("Your message is back in the box below.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("words a chat failure by kind, and never as an AI message reading 'Error'", () => {
    expect(failureWords({ kind: "timeout" }, "chat")).toEqual({
      message: "That query was a bit complex and timed out. Try breaking it into smaller questions.",
      detail: "We checked the thread for a late reply first. There wasn’t one.",
      canRetry: true,
    });
    expect(failureWords({ kind: "rateLimited" }, "chat").message).toBe("You’re sending messages too quickly. Please wait a moment.");
    expect(failureWords({ kind: "error" }, "chat", { fileCount: 1 })).toEqual({
      message: "The advisor couldn’t answer that one.",
      detail: "Your message and file are back in the box below.",
      canRetry: true,
    });
    expect(failureWords({ kind: "error" }, "chat", { fileCount: 2 }).detail).toBe("Your message and files are back in the box below.");
    expect(failureWords({ kind: "error" }, "scheduleAi", { scheduleName: "Plan A", fileCount: 2 }).detail).toBe(
      "Your question and files are back in the box below. Plan A is unchanged.",
    );
    expect(failureWords({ kind: "limit", limit: "threadMessages", message: "This conversation has reached its 15-message limit. Please start a new chat to continue." }, "chat")).toEqual({
      message: "This conversation has reached its 15-message limit. Please start a new chat to continue.",
      detail: "",
      canRetry: false,
    });
  });

  it("words a Schedule AI failure about its schedule, and the BE-01 server failure as unavailable", () => {
    expect(failureWords({ kind: "unavailable" }, "scheduleAi", { scheduleName: "Plan A" })).toEqual({
      message: "Schedule AI is unavailable right now.",
      detail: "Your question is back in the box below. Plan A, its conflicts, walks and the export work without it.",
      canRetry: true,
    });
    expect(failureWords({ kind: "timeout" }, "scheduleAi", { scheduleName: "Plan A" }).detail).toBe("Your question is back in the box below. Plan A is unchanged.");
  });

  it("offers Retry only where it can help", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<AiFailureRow failure={{ kind: "timeout" }} assistant="chat" onRetry={onRetry} />);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    rerender(<AiFailureRow failure={{ kind: "limit", limit: "budget", message: "You’ve reached the $5.00 AI usage limit." }} assistant="chat" onRetry={onRetry} />);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("You’ve reached the $5.00 AI usage limit.");
  });

  it("words the server’s own deadline as the timeout, without claiming the thread was checked (turn status)", () => {
    expect(failureWords({ kind: "deadline" }, "chat", { fileCount: 1 })).toEqual({
      message: "That query was a bit complex and timed out. Try breaking it into smaller questions.",
      detail: "Your message and file are back in the box below.",
      canRetry: true,
    });
    expect(failureWords({ kind: "deadline" }, "scheduleAi", { scheduleName: "Plan A" })).toEqual({
      message: "Schedule AI couldn’t answer that one.",
      detail: "Your question is back in the box below. Plan A is unchanged.",
      canRetry: true,
    });
  });

  it("prints a stored failed turn as history: the copy deck’s line, not read out, Ask again only when offered", async () => {
    const onAskAgain = vi.fn();
    const { rerender } = render(<UnansweredTurnRow reason="timeout" assistant="chat" onAskAgain={onAskAgain} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("That query was a bit complex and timed out. Try breaking it into smaller questions.")).toBeInTheDocument();
    expect(screen.getByText("It didn’t count toward this chat’s 15 messages.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(onAskAgain).toHaveBeenCalledOnce();
    rerender(<UnansweredTurnRow reason="error" assistant="chat" />);
    expect(screen.getByText("The advisor couldn’t answer that one.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<UnansweredTurnRow reason="timeout" assistant="scheduleAi" />);
    expect(screen.getByText("Schedule AI couldn’t answer that one.")).toBeInTheDocument();
    expect(screen.getByText("It didn’t count toward this conversation’s 20 messages.")).toBeInTheDocument();
  });

  it("notes an answer that stopped at the step limit, naming who stopped", () => {
    const { rerender } = render(<StoppedEarlyNote assistant="chat" answer="CS 341 has three lectures." />);
    expect(screen.getByText(/^The advisor stopped before finishing, so this answer may be incomplete\./)).toBeInTheDocument();
    rerender(<StoppedEarlyNote assistant="scheduleAi" answer="Plan A has room on Fridays." />);
    expect(screen.getByText(/^Schedule AI stopped before finishing/)).toBeInTheDocument();
  });

  it("adds no note under the server’s own step-limit sentence, which already says it stopped", () => {
    const serverSentence =
      "This question needed more lookups than one answer may use, so I stopped before finishing. Please ask about one course or one requirement at a time.";
    const { container } = render(<StoppedEarlyNote assistant="chat" answer={serverSentence} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says a sent message whose reply cannot be read was sent: a notice, no Retry, nothing back in the box", () => {
    const { rerender } = render(<UnreadReplyNote assistant="chat" />);
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("Your message was sent, but the advisor’s reply couldn’t be shown here.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<UnreadReplyNote assistant="scheduleAi" />);
    expect(screen.getByRole("status")).toHaveTextContent("Schedule AI’s reply couldn’t be shown here.");
  });

  it("holds whether the unreadable turn was answered or failed: saved, and asking again costs nothing if it went unanswered (frontend review 2)", () => {
    // The reply cannot be read, so the turn may have been answered or may be a stored failure, for
    // which asking again is right. Never "nothing needs sending again".
    const { rerender } = render(<UnreadReplyNote assistant="chat" />);
    expect(screen.getByRole("status")).toHaveTextContent(
      `It is saved with the conversation. If the advisor couldn’t answer it, it didn’t count toward this chat’s ${limits.chatMessagesPerThread} messages, so you can ask again.`,
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(/nothing needs sending/i);
    rerender(<UnreadReplyNote assistant="scheduleAi" />);
    expect(screen.getByRole("status")).toHaveTextContent(
      `It is saved with the conversation. If Schedule AI couldn’t answer it, it didn’t count toward this conversation’s ${limits.scheduleAiMessagesPerThread} messages, so you can ask again.`,
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(/nothing needs sending/i);
  });

  it("shows the warm-up reply as a passing notice with Send again (CH-25)", async () => {
    const onSendAgain = vi.fn();
    render(<WarmUpRow onSendAgain={onSendAgain} />);
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("The advisor is warming up after a restart. This usually takes 10 to 20 seconds.");
    expect(notice).toHaveTextContent("It was not saved to the thread.");
    expect(notice.querySelector('[data-tone="unknown"]')).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Send again" }));
    expect(onSendAgain).toHaveBeenCalledOnce();
  });
});

describe("LimitNotice, LimitRow and MessagesLeft (CH-19, CH-24, AI-17)", () => {
  it("offers a new chat for a full thread, keeping the student’s draft when the page does", async () => {
    const onStartNew = vi.fn();
    const { rerender } = render(<LimitNotice limit="threadMessages" assistant="chat" draftKept={{ fileCount: 1 }} onStartNew={onStartNew} />);
    expect(screen.getByText("Your message and file are kept for the new chat.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start a new chat" }));
    expect(onStartNew).toHaveBeenCalledOnce();
    rerender(<LimitNotice limit="threadMessages" assistant="chat" draftKept={{ fileCount: 0 }} onStartNew={onStartNew} />);
    expect(screen.getByText("Your message is kept for the new chat.")).toBeInTheDocument();
    rerender(<LimitNotice limit="threadLocked" assistant="chat" onStartNew={onStartNew} />);
    expect(screen.getByText("This thread has reached 15 messages. You can still read it.")).toBeInTheDocument();
  });

  it("offers the contact address for the spent budget, and the thread list for 30 threads", () => {
    const { rerender } = render(<LimitNotice limit="budget" assistant="chat" />);
    expect(screen.getByText("You’ve reached the $5.00 AI usage limit. Courses, schedules and the watchlist still work.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Email meet@goodbyequest.com" })).toHaveAttribute("href", expect.stringMatching(/^mailto:meet@goodbyequest\.com/));
    rerender(<LimitNotice limit="threadCount" assistant="chat" onOpenHistory={() => undefined} />);
    expect(screen.getByText("You’ve reached the 30-chat limit. Delete an old chat to start a new one.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open chats" })).toBeInTheDocument();
  });

  it("speaks of Schedule AI’s 20 messages and its schedule", () => {
    const { rerender } = render(<LimitNotice limit="threadLocked" assistant="scheduleAi" note="You can still apply P1." onStartNew={() => undefined} />);
    expect(screen.getByText("This conversation used all 20 messages, so it is read-only. You can still apply P1.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New conversation" })).toBeInTheDocument();
    rerender(<LimitNotice limit="threadMessages" assistant="scheduleAi" scheduleName="Plan A" onStartNew={() => undefined} />);
    expect(screen.getByText("Start a new conversation to keep asking about Plan A.")).toBeInTheDocument();
    rerender(<LimitNotice limit="budget" assistant="scheduleAi" scheduleName="Plan A" />);
    expect(screen.getByText("You’ve reached the $5.00 AI usage limit. Plan A, Courses and the watchlist still work.")).toBeInTheDocument();
  });

  it("prints the server’s own sentence in the conversation", () => {
    render(<LimitRow message="This conversation has reached its 15-message limit. Please start a new chat to continue." />);
    expect(screen.getByRole("alert")).toHaveTextContent("This conversation has reached its 15-message limit. Please start a new chat to continue.");
  });

  it("counts messages left: plain, caution from five, and the Full mark at none", () => {
    const { rerender, container } = render(<MessagesLeft remaining={13} limit={15} />);
    expect(container).toHaveTextContent("13 of 15 messages left");
    expect(container.firstElementChild).toHaveAttribute("data-tone", "plain");
    rerender(<MessagesLeft remaining={5} limit={15} />);
    expect(container.firstElementChild).toHaveAttribute("data-tone", "nearlyFull");
    rerender(<MessagesLeft remaining={-1} limit={20} />);
    expect(container).toHaveTextContent("0 of 20 messages left");
    expect(container.firstElementChild).toHaveAttribute("data-tone", "full");
  });
});

describe("StudentTurn and AdvisorReply", () => {
  it("prints the student’s turn with its key, its lines and its files (CH-34)", () => {
    render(<StudentTurn text={"Compare CS 341\nwith CS 350"} time={new Date(2026, 10, 16, 10, 21)} attachments={["degree-audit.pdf"]} />);
    expect(screen.getByText("You", { exact: false })).toHaveTextContent("You · 10:21");
    expect(screen.getByText(/Compare CS 341/)).toHaveClass("whitespace-pre-wrap");
    expect(screen.getByRole("list", { name: "Attached files" })).toHaveTextContent("PDFdegree-audit.pdf");
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("opens the reply with the speaker and the time, in the panel’s compact size when asked", () => {
    const { container } = render(
      <AdvisorReply speaker="Schedule AI" time={new Date(2026, 10, 16, 10, 23)} size="compact">
        <p>Body</p>
      </AdvisorReply>,
    );
    expect(screen.getByText("Schedule AI", { exact: false })).toHaveTextContent("Schedule AI 10:23");
    expect(container.firstElementChild).toHaveClass("border-t-2", "text-ui");
  });
});

describe("ConversationSkeleton (map 5.10, CH-29, spec m.5 ai-loading)", () => {
  it("names what is loading and draws the turns as still bars, hidden from screen readers", () => {
    const { container } = render(<ConversationSkeleton speaker="Schedule AI" size="compact" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading this conversation…");
    const turns = container.querySelector('[aria-hidden="true"]');
    expect(turns).toHaveTextContent("YouSchedule AI");
    expect(turns?.querySelectorAll(".bg-muted")).toHaveLength(5);
  });
});
