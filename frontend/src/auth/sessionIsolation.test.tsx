import { useQuery } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react";
import type { RouteObject } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createUserStore } from "@/stores/createUserStore";
import { useSession } from "./AuthContext";
import { RequireAuth } from "./RequireAuth";
import { ALICE, BOB, createFakeAuth, renderWithFakeAuth, tokenFor } from "./testing/fakeAuth";
import { useSignOut } from "./useSignOut";

// G-15 / BUG-05: after A signs out and B signs in on the same browser, B sees none of A's chat,
// drafts, Schedule AI conversation, thread ids or selected term, and B's first request carries
// B's token. Stand-ins for the real per-user stores (owned by the page packages) are created
// with the same factory.

const chatUi = createUserStore("isolation-chat-ui", {
  version: 1,
  schema: z.object({ lastThreadId: z.number().nullable(), draft: z.string() }),
  initialState: { lastThreadId: null, draft: "" },
});
const selectedTerm = createUserStore("isolation-term", {
  version: 1,
  schema: z.object({ code: z.string().nullable() }),
  initialState: { code: null },
});

/** Stands in for the API client: records which token each request carried. */
const sentTokens: (string | null)[] = [];

function ChatPage() {
  const { getToken, user } = useSession();
  const { lastThreadId, draft } = chatUi();
  const term = selectedTerm((state) => state.code);
  const { signOut } = useSignOut();
  const threads = useQuery({
    queryKey: ["chat", "threads", "chat"],
    queryFn: async () => {
      const token = await getToken();
      sentTokens.push(token);
      return token === tokenFor(ALICE) ? ["Alice’s thread 9254"] : [];
    },
  });
  return (
    <main>
      <h1>Chat for {user?.email}</h1>
      <p>Thread: {String(lastThreadId)}</p>
      <p>Draft: {draft}</p>
      <p>Term: {String(term)}</p>
      <p>Threads: {threads.data?.join(", ") ?? "loading"}</p>
      <button type="button" onClick={signOut}>
        Sign Out
      </button>
    </main>
  );
}

const routes: RouteObject[] = [
  { path: "/", element: <h1>Landing</h1> },
  { path: "/auth", element: <h1>Sign in</h1> },
  {
    path: "/app/*",
    element: (
      <RequireAuth>
        <ChatPage />
      </RequireAuth>
    ),
  },
];

describe("two accounts on one browser (G-15, BUG-05)", () => {
  it("shows the second account none of the first account’s data, and sends the second account’s token", async () => {
    sentTokens.length = 0;
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    const { user, router } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    expect(await screen.findByText("Threads: Alice’s thread 9254")).toBeVisible();
    act(() => {
      chatUi.setState({ lastThreadId: 9254, draft: "Alice’s unsent question" });
      selectedTerm.setState({ code: "1265" });
    });

    await user.click(screen.getByRole("button", { name: "Sign Out" }));
    await screen.findByRole("heading", { name: "Landing" });

    sentTokens.length = 0;
    act(() => auth.signInAs(BOB));
    await act(() => router.navigate("/app/chat"));

    expect(await screen.findByRole("heading", { name: "Chat for bob@uwaterloo.ca" })).toBeVisible();
    expect(await screen.findByText("Threads:")).toBeVisible();
    expect(screen.getByText("Thread: null")).toBeVisible();
    expect(screen.getByText("Draft:")).toBeVisible();
    expect(screen.getByText("Term: null")).toBeVisible();
    expect(sentTokens).toEqual([tokenFor(BOB)]);
    expect(Object.keys(window.localStorage).filter((key) => key.includes(ALICE.id))).toEqual([]);
  });

  it("keeps the first account’s data for the first account when nobody signed out in between", async () => {
    sentTokens.length = 0;
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    await screen.findByText("Threads: Alice’s thread 9254");
    act(() => chatUi.setState({ lastThreadId: 9254, draft: "Alice’s unsent question" }));

    act(() => auth.signInAs(BOB));
    expect(await screen.findByText("Draft:")).toBeVisible();
    act(() => auth.signInAs(ALICE));

    expect(await screen.findByText("Draft: Alice’s unsent question")).toBeVisible();
    expect(screen.getByText("Thread: 9254")).toBeVisible();
  });
});
