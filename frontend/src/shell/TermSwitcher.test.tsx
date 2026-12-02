import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Term } from "@/api/hooks/terms";
import { TermSwitcher } from "./TermSwitcher";

// The term menu's chunk fails to download, as after a deploy that removed it or on a dropped connection.
vi.mock("./TermMenu", () => {
  throw new Error("Failed to fetch dynamically imported module: /assets/TermMenu.js");
});

const WINTER: Term = { code: "1271", label: "Winter 2027", isDefault: true };
const SPRING: Term = { code: "1275", label: "Spring 2027", isDefault: false };

describe("TermSwitcher when the term menu’s code cannot load (SH-09)", () => {
  it("keeps printing the active term in place of the menu", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(<TermSwitcher terms={[WINTER, SPRING]} selected={WINTER} />);

    await waitFor(() => expect(warn).toHaveBeenCalledWith("Term menu failed and was switched off", expect.any(Error)));
    expect(screen.getByText("Winter 2027")).toBeVisible();
    expect(screen.getByText("Term")).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
