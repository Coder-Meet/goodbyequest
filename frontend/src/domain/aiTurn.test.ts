import { describe, expect, it } from "vitest";
import { isUnanswered, saysItStoppedEarly, storedReplyTo, turnOutcome } from "./aiTurn";

describe("AI turn outcomes (the reworked backend's `status`)", () => {
  it("reads each status, a stored not_ready as a failed turn", () => {
    expect((["ok", "step_limit", "timeout", "error", "not_ready"] as const).map(turnOutcome)).toEqual(["answered", "stoppedEarly", "timeout", "error", "error"]);
  });

  it("calls only a timeout or an error unanswered: an answer that stopped early is still an answer", () => {
    expect((["answered", "stoppedEarly", "timeout", "error"] as const).map(isUnanswered)).toEqual([false, false, true, true]);
  });

  it("recognises the server's own step-limit sentence (chat.py STEP_LIMIT_REPLY), and only that", () => {
    expect(
      saysItStoppedEarly(
        "This question needed more lookups than one answer may use, so I stopped before finishing. Please ask about one course or one requirement at a time.",
      ),
    ).toBe(true);
    expect(saysItStoppedEarly("CS 341 has three lectures. This question needed more lookups than one answer may use.")).toBe(false);
  });
});

/** The stored reply to a message whose answer could not be read (frontend review 2, 2026-12-01). */
describe("storedReplyTo", () => {
  const turn = (question: string, reply: string) => [
    { role: "user", content: question },
    { role: "assistant", content: reply },
  ] as const;

  it("takes the newest reply when it answers the newest question and that question is the message sent", () => {
    expect(storedReplyTo([...turn("Is CS 341 hard?", "Fairly."), ...turn("And CS 350?", "Less so.")], "And CS 350?")).toEqual({ role: "assistant", content: "Less so." });
    // The server keeps the message as sent; spaces around it are not a different message.
    expect(storedReplyTo(turn("And CS 350?", "Less so."), "  And CS 350?\n")).toEqual({ role: "assistant", content: "Less so." });
  });

  it("never takes an earlier turn’s reply for a message that was not stored (a warm-up answer stores nothing)", () => {
    expect(storedReplyTo(turn("Is CS 341 hard?", "Fairly."), "And CS 350?")).toBeNull();
  });

  it("finds no reply when the newest question has none after it, or there is no question at all", () => {
    expect(storedReplyTo([...turn("Is CS 341 hard?", "Fairly."), { role: "user", content: "And CS 350?" }], "And CS 350?")).toBeNull();
    expect(storedReplyTo([{ role: "assistant", content: "Hello." }], "Hello?")).toBeNull();
    expect(storedReplyTo([], "Hello?")).toBeNull();
  });
});
