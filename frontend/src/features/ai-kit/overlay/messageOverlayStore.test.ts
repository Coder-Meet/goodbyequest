import { act } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CourseSummary } from "@/domain";
import { resetUserStores, setStoreUser } from "@/stores/createUserStore";
import { proposal, swapProposal } from "../testing/proposals";
import { MAX_OVERLAY_ENTRIES, messageOverlayStore, overlayKeys, saveMessageOverlay, updateProposalCard } from "./messageOverlayStore";

const CS341: CourseSummary = {
  id: "CS 341",
  subject: "CS",
  title: "Algorithms",
  credits: null,
  breadth: "Applied Science",
  ratings: { liked: 4.3, easy: 2.6, useful: 4.9 },
  reviewCount: 737,
};

const entry = (key: string) => messageOverlayStore.getState().entries[key];
const storageKey = (user: string) => `gq:${user}:message-overlays`;

describe("messageOverlayStore (map 3.6, 5.6; CH-42, BUG-34)", () => {
  it("keeps chips, proposals and file names per message, and reads proposals back as they were", () => {
    act(() => setStoreUser("user_a"));
    const proposals = [swapProposal(), proposal({ action: "replace", section_id: 5998, section_code: "TUT 101" })];
    saveMessageOverlay(overlayKeys.chat(9288), { courses: [CS341], proposals, attachments: ["degree-audit.pdf"], targetScheduleId: 412 }, 1000);
    expect(entry("chat:9288")).toMatchObject({ savedAt: 1000, courses: [CS341], attachments: ["degree-audit.pdf"], card: { targetScheduleId: 412 } });
    expect(entry("chat:9288")?.proposals.map((raw) => [raw.action, raw.section_id, raw.old_section_id])).toEqual([
      ["swap", 5891, 5607],
      // The model's own word is kept, so the row can name it when it is read back.
      ["replace", 5998, null],
    ]);
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey("user_a")) ?? "null");
    expect(stored).toMatchObject({ version: 1, state: { entries: { "chat:9288": { courses: [{ id: "CS 341" }] } } } });
  });

  it("merges a later save into what was kept, and never moves a target already chosen (BUG-45)", () => {
    act(() => setStoreUser("user_a"));
    saveMessageOverlay("chat:1", { courses: [CS341], targetScheduleId: 412 }, 1);
    updateProposalCard("chat:1", (card) => ({ ...card, removed: [1] }), 2);
    saveMessageOverlay("chat:1", { attachments: ["a.pdf"], targetScheduleId: 418 }, 3);
    expect(entry("chat:1")).toMatchObject({ courses: [CS341], attachments: ["a.pdf"], card: { removed: [1], targetScheduleId: 412 } });
  });

  it("creates the entry when the card changes before anything was saved", () => {
    act(() => setStoreUser("user_a"));
    updateProposalCard(overlayKeys.scheduleAi(9310, 77), (card) => ({ ...card, dismissed: true }));
    expect(entry("schedule-ai:9310:77")?.card.dismissed).toBe(true);
  });

  it("keeps the newest 300 messages", () => {
    act(() => setStoreUser("user_a"));
    for (let id = 0; id < MAX_OVERLAY_ENTRIES + 5; id += 1) saveMessageOverlay(overlayKeys.chat(id), { attachments: [] }, id);
    const keys = Object.keys(messageOverlayStore.getState().entries);
    expect(keys).toHaveLength(MAX_OVERLAY_ENTRIES);
    expect(keys).not.toContain("chat:4");
    expect(keys).toContain("chat:5");
    expect(keys).toContain(`chat:${MAX_OVERLAY_ENTRIES + 4}`);
  });

  it("shows one account none of another’s, and forgets them at sign-out (G-15)", () => {
    act(() => setStoreUser("user_a"));
    saveMessageOverlay("chat:42", { attachments: ["a-private.pdf"] }, 1);
    act(() => setStoreUser("user_b"));
    expect(entry("chat:42")).toBeUndefined();
    act(() => setStoreUser("user_a"));
    expect(entry("chat:42")?.attachments).toEqual(["a-private.pdf"]);
    act(() => resetUserStores("user_a"));
    expect(window.localStorage.getItem(storageKey("user_a"))).toBeNull();
  });

  it("drops a stored message that no longer fits, and keeps the rest (BUG-07, G-16)", () => {
    const good = {
      savedAt: 1,
      courses: [],
      attachments: ["ok.pdf"],
      proposals: [],
      card: { removed: [], dismissed: false, targetScheduleId: null, applied: null },
    };
    window.localStorage.setItem(
      storageKey("user_c"),
      JSON.stringify({
        version: 1,
        state: {
          entries: {
            good,
            broken: { savedAt: "yesterday" },
            halfBroken: { ...good, attachments: "not a list", proposals: [{ action: "add" }], card: { removed: "x" } },
          },
        },
      }),
    );
    act(() => setStoreUser("user_c"));
    const { entries } = messageOverlayStore.getState();
    expect(Object.keys(entries).sort()).toEqual(["good", "halfBroken"]);
    expect(entries.halfBroken).toMatchObject({ attachments: [], proposals: [], card: { removed: [], dismissed: false } });
  });

  it("forgets a kept apply result in which nothing was applied, so the card never reads Applied over an unchanged schedule (PC-14)", () => {
    const applied = (outcome: "applied" | "failed") => ({
      at: 1,
      scheduleId: 412,
      scheduleName: "Plan A",
      outcomes: [{ row: 0, outcome, failure: outcome === "failed" ? "other" : null }],
      overlaps: [],
    });
    const withApplied = (record: ReturnType<typeof applied>) => ({
      savedAt: 1,
      courses: [],
      attachments: [],
      proposals: [],
      card: { removed: [], dismissed: false, targetScheduleId: 412, applied: record },
    });
    window.localStorage.setItem(
      storageKey("user_d"),
      JSON.stringify({ version: 1, state: { entries: { nothing: withApplied(applied("failed")), something: withApplied(applied("applied")) } } }),
    );
    act(() => setStoreUser("user_d"));
    const { entries } = messageOverlayStore.getState();
    expect(entries.nothing?.card).toMatchObject({ targetScheduleId: 412, applied: null });
    expect(entries.something?.card.applied?.outcomes).toEqual([{ row: 0, outcome: "applied", failure: null }]);
  });
});
