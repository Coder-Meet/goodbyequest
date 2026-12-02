import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfigurationError } from "./ConfigurationError";
import { ErrorScreen } from "./ErrorScreen";
import { reloadPage } from "./reload";
import { RootErrorBoundary } from "./RootErrorBoundary";

vi.mock("./reload", () => ({ reloadPage: vi.fn() }));

const RAW_ERROR = "Cannot read properties of undefined (reading 'sections')";

function Broken(): never {
  throw new TypeError(RAW_ERROR);
}

describe("RootErrorBoundary (G-19)", () => {
  it("renders its children when nothing fails", () => {
    render(
      <RootErrorBoundary>
        <p>All good</p>
      </RootErrorBoundary>,
    );
    expect(screen.getByText("All good")).toBeVisible();
  });

  it("replaces a crashed tree with the full crash screen and logs the error", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <RootErrorBoundary>
        <Broken />
      </RootErrorBoundary>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "This page broke." })).toBeVisible();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("button", { name: "Reset saved data" })).toBeVisible();
    expect(log).toHaveBeenCalledWith("Unhandled render error", expect.objectContaining({ message: RAW_ERROR }), expect.any(String));
  });

  it("keeps the raw error out of sight, folded under Error details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(
      <RootErrorBoundary>
        <Broken />
      </RootErrorBoundary>,
    );

    const details = screen.getByText(`TypeError: ${RAW_ERROR}`);
    expect(details).not.toBeVisible();

    await user.click(screen.getByText("Error details"));
    expect(details).toBeVisible();
  });
});

describe("ErrorScreen actions (G-19, BUG-07)", () => {
  it("reloads the page", async () => {
    const user = userEvent.setup();
    render(<ErrorScreen error={new Error("x")} />);
    await user.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("clears the app’s saved data, then reloads, so a bad stored value cannot crash the next load too", async () => {
    window.localStorage.setItem("gq:user_1:schedule-ui", '{"version":1,"state":{"days":"oops"}}');
    window.localStorage.setItem("gq-theme", "dark");
    // The old app's keys stay for a rollback; this app read them once and never reads them again.
    window.localStorage.setItem("cm-course-colors", '{"CS 135":2}');
    const user = userEvent.setup();
    render(<ErrorScreen error={new Error("x")} />);

    await user.click(screen.getByRole("button", { name: "Reset saved data" }));

    expect(Object.keys(window.localStorage).sort()).toEqual(["cm-course-colors", "gq-theme"]);
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("says a reload fixes it when the app’s code could not be downloaded", () => {
    render(<ErrorScreen error={new TypeError("Failed to fetch dynamically imported module: /assets/AppRoute-1a2b.js")} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Part of GoodbyeQuest couldn’t be downloaded, usually because a new version came out or the connection dropped. Reloading fixes it.",
    );
  });

  it("has no error details when nothing was caught", () => {
    render(<ErrorScreen />);
    expect(screen.queryByText("Error details")).not.toBeInTheDocument();
  });

  it("says what is safe, and that the reset leaves the account alone", () => {
    render(<ErrorScreen error={new Error("x")} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your schedules, chats and watchlist are saved with your account, not in this browser. Reloading usually fixes it.",
    );
    expect(screen.getByText(/^Reset saved data clears what this browser remembers/)).toHaveTextContent("It doesn’t touch your account.");
  });
});

describe("ConfigurationError (G-20)", () => {
  it("names the product and lists every problem", () => {
    render(<ConfigurationError problems={["VITE_CLERK_PUBLISHABLE_KEY is not set.", "VITE_API_URL must be absolute."]} />);
    expect(screen.getByRole("heading", { name: "GoodbyeQuest is not configured correctly" })).toBeVisible();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "VITE_CLERK_PUBLISHABLE_KEY is not set.",
      "VITE_API_URL must be absolute.",
    ]);
  });
});
