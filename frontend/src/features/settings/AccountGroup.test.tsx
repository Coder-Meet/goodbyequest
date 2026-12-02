import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEMO_USER } from "@/demo/demoSession";
import { AccountGroup } from "./AccountGroup";
import { renderInSession } from "./testing/renderInSession";

const account = () => screen.getByRole("region", { name: "Account" });
const keys = () => within(account()).queryAllByRole("term").map((term) => term.textContent);

describe("AccountGroup (ST-01, ST-02)", () => {
  it("shows the account’s picture beside the name, and the address", () => {
    renderInSession(<AccountGroup />, { account: { ...DEMO_USER, avatarUrl: "https://img.clerk.com/demo.png" } });
    expect(keys()).toEqual(["Name", "Email", "Sign-in"]);
    const picture = within(account()).getByRole("presentation");
    expect(picture).toHaveAttribute("src", "https://img.clerk.com/demo.png");
    expect(picture.parentElement).toHaveTextContent("Demo Student");
  });

  it("falls back to the user icon when the picture does not load", () => {
    renderInSession(<AccountGroup />, { account: { ...DEMO_USER, avatarUrl: "https://img.clerk.com/gone.png" } });
    fireEvent.error(within(account()).getByRole("presentation"));
    expect(within(account()).queryByRole("presentation")).not.toBeInTheDocument();
    expect(account().querySelector('svg[data-icon="user"]')).not.toBeNull();
  });

  it.each([
    ["no name", null],
    ["a blank name", "   "],
  ])("with %s, names the account by its address, printed once, beside the icon (ST-02)", (_case, name) => {
    renderInSession(<AccountGroup />, { account: { ...DEMO_USER, name } });
    expect(keys()).toEqual(["Email", "Sign-in"]);
    expect(within(account()).getAllByText(DEMO_USER.email)).toHaveLength(1);
    expect(account().querySelector('svg[data-icon="user"]')?.parentElement).toHaveTextContent(DEMO_USER.email);
  });

  it("shows still rows and says what is loading while the account loads (ST-02)", () => {
    renderInSession(<AccountGroup />, { account: null });
    expect(within(account()).getByRole("status")).toHaveTextContent("Loading your account…");
    expect(keys()).toEqual([]);
    expect(account()).not.toHaveTextContent("@");
  });
});
