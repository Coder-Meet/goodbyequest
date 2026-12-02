import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { userMessage } from "@/api";
import { server } from "@/test/server";
import { SectionList } from "../section/SectionList";
import { renderKit, spyOnToasts, WINTER_2027 } from "../testing/renderKit";
import { answer, recordRequests, termMismatchBody } from "../testing/requests";
import { section } from "../testing/sections";

const WATCHLIST = "*/api/watchlist";

function renderSections(classNumbers: readonly number[]) {
  return renderKit(<SectionList term={WINTER_2027} label="Sections" sections={classNumbers.map(section)} />);
}

const watchButton = (name: string) => screen.findByRole("button", { name: `Watch ${name}` });

describe("Watch (CO-33 to CO-35)", () => {
  it("watches a full section for the selected term, says so, and then reads 'Watching' (CO-34, CO-35)", async () => {
    const toasts = spyOnToasts();
    const posts = recordRequests("post", WATCHLIST);
    const { user, backend, address } = renderSections([6073]);
    await user.click(await watchButton("CS 479 LEC 001"));

    expect(await screen.findByRole("link", { name: /^Watching\s?\. CS 479 LEC 001 is on your watchlist\. Open watchlist$/ })).toBeInTheDocument();
    expect(posts.map((request) => request.body)).toEqual([{ section_id: 6073, course_id: "CS 479", term_code: "1271" }]);
    expect(backend.db().account.watchlist.some((row) => row.sectionId === 6073)).toBe(true);
    expect(toasts.success).toHaveBeenCalledWith("Added CS 479 LEC 001 to your watchlist.", expect.anything());

    const action = toasts.success.mock.calls[0]?.[1]?.action;
    expect(action?.label).toBe("Open watchlist");
    act(() => action?.onClick());
    expect(address()).toBe("/app/watchlist");
  });

  it("stays pending, sending one request however often it is clicked, until the watchlist shows the section (CO-35)", async () => {
    spyOnToasts();
    const posts = recordRequests("post", WATCHLIST);
    let lists = 0;
    let release: (() => void) | null = null;
    server.use(
      http.get(WATCHLIST, async () => {
        lists += 1;
        if (lists === 1) return;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }),
    );
    const { user } = renderSections([6073]);
    const button = await watchButton("CS 479 LEC 001");
    await user.dblClick(button);

    await waitFor(() => expect(release).not.toBeNull());
    expect(screen.getByRole("button", { name: "Adding CS 479 LEC 001 to your watchlist" })).toBeDisabled();
    act(() => release?.());
    await screen.findByRole("link", { name: /CS 479 LEC 001 is on your watchlist/ });
    expect(posts).toHaveLength(1);
  });

  it("keeps the keyboard’s place: focus moves from Watch to the Watching link that replaces it (G-21)", async () => {
    spyOnToasts();
    const { user } = renderSections([6073]);
    (await watchButton("CS 479 LEC 001")).focus();
    await user.keyboard("{Enter}");
    const link = await screen.findByRole("link", { name: /CS 479 LEC 001 is on your watchlist/ });
    await waitFor(() => expect(link).toHaveFocus());
  });

  it("says a section already on the watchlist is already there, as information (CO-34)", async () => {
    const toasts = spyOnToasts();
    answer("post", WATCHLIST, { detail: "Already in watchlist" }, 409);
    const { user } = renderSections([6073]);
    await user.click(await watchButton("CS 479 LEC 001"));

    await waitFor(() => expect(toasts.info).toHaveBeenCalledWith("CS 479 LEC 001 is already on your watchlist."));
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("passes the server’s own sentence on for a full watchlist (CO-34)", async () => {
    const toasts = spyOnToasts();
    answer("post", WATCHLIST, { detail: "Watchlist limit reached (5 max). Remove an item first." }, 429);
    const { user } = renderSections([6073]);
    await user.click(await watchButton("CS 479 LEC 001"));

    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
    expect(userMessage(toasts.error.mock.calls[0]?.[0])).toBe("Watchlist limit reached (5 max). Remove an item first.");
  });

  it("explains a section that is not in the term, naming the term by its label (400 term_mismatch)", async () => {
    const toasts = spyOnToasts();
    answer("post", WATCHLIST, termMismatchBody(6073, "CS 479"), 400);
    const { user } = renderSections([6073]);
    await user.click(await watchButton("CS 479 LEC 001"));

    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("CS 479 LEC 001 isn’t offered in Winter 2027, so it can’t be watched."));
    // One toast, ours: the data layer's would print the server's sentence with the term's code.
    expect(toasts.error).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Watch CS 479 LEC 001" })).toBeEnabled();
  });

  it("prints 'Watching' with the alert’s state for sections already watched (DESIGN-SPEC m.3)", async () => {
    renderSections([4904, 8503, 5607]);
    const armed = await screen.findByRole("link", { name: /^Watching Alert on\s?\. BET 210 LEC 081 is on your watchlist\. Open watchlist$/ });
    expect(armed).toHaveAttribute("href", "/app/watchlist");
    expect(screen.getByRole("link", { name: /^Watching Emailed 12 Nov\s?\. CS 479 LEC 003 is on your watchlist\. Open watchlist$/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Watching\s?\. CS 341 LEC 001 is on your watchlist\. Open watchlist$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Watch / })).toBeNull();
  });

  it("switches Watch off with its reason once the term’s 5 slots are used, and links to the watchlist", async () => {
    spyOnToasts();
    const { user } = renderSections([6073, 6237]);
    await user.click(await watchButton("CS 479 LEC 001"));
    await screen.findByRole("link", { name: /CS 479 LEC 001 is on your watchlist/ });

    const off = screen.getByRole("button", { name: "Watch CS 479 LEC 002" });
    expect(off).toBeDisabled();
    expect(off).toHaveAccessibleDescription(/Watchlist full: 5 of 5 sections\. Stop watching one to watch this\./);
    const row = off.closest<HTMLElement>('[role="row"]');
    expect(row === null ? null : within(row).getByRole("link", { name: "Open watchlist" })).toHaveAttribute("href", "/app/watchlist");
  });

  it("offers nothing for watching until the watchlist has answered, then offers Watch even if it failed", async () => {
    const held: { fail: (() => void) | null } = { fail: null };
    server.use(
      http.get(
        WATCHLIST,
        () =>
          new Promise<Response>((resolve) => {
            held.fail = () => resolve(HttpResponse.text("Internal Server Error", { status: 500 }));
          }),
      ),
    );
    renderSections([6073]);
    await screen.findByRole("button", { name: "Add CS 479 LEC 001 to a schedule" });
    await waitFor(() => expect(held.fail).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Watch CS 479 LEC 001" })).toBeNull();
    act(() => held.fail?.());
    expect(await watchButton("CS 479 LEC 001")).toBeEnabled();
  });
});
