import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { useChatThreads } from "@/api/hooks/chat";
import { createFakeBackend, deferred, json, renderWithData } from "@/api/testing";
import { buildThreadSummary } from "@/test/factories";
import { ThreadList } from "./ThreadList";

function AllChats() {
  const threads = useChatThreads();
  return (
    <ThreadList threads={threads} query="" onClearSearch={() => undefined} openThreadId={null} waitingThreadId={null} onOpen={() => undefined} onDelete={() => undefined} />
  );
}

describe("ThreadList", () => {
  it("keeps its failure with Retry busy until the retry answers, then lists the chats (CH-27, lead ruling 13g)", async () => {
    const backend = createFakeBackend();
    const retried = deferred<Response>();
    let calls = 0;
    backend.on("GET", "/api/chat/threads", () => {
      calls += 1;
      return calls === 1 ? json({ detail: "Internal Server Error" }, 500) : retried.promise;
    });
    renderWithData(
      <MemoryRouter>
        <AllChats />
      </MemoryRouter>,
      { backend },
    );
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent(/^Couldn.t load your chats\./);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    const retry = screen.getByRole("button", { name: "Retry" });
    await waitFor(() => expect(retry).toHaveAttribute("aria-busy", "true"));
    expect(retry).toBeDisabled();
    expect(failure).toBeInTheDocument();
    expect(screen.queryByText("Loading chats…")).not.toBeInTheDocument();

    retried.resolve(json([buildThreadSummary({ id: 9288, title: "CS 341 next term" })]));
    expect(await screen.findByRole("link", { name: /CS 341 next term/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
