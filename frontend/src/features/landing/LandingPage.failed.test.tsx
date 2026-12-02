import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { reloadPage } from "@/app/reload";
import { renderWithProviders } from "@/test/render";

vi.mock("@/app/reload", () => ({ reloadPage: vi.fn() }));

// What a browser reports when a deploy replaced the chunk the open tab still asks for.
vi.mock("./sections/Deferred", () => {
  throw new TypeError("Failed to fetch dynamically imported module: /assets/Deferred-old.js");
});

describe("when the chapters' chunk cannot be downloaded", () => {
  it("keeps the hero and says so in place of the chapters, with a Reload", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { user } = renderWithProviders({ route: "/", auth: "signedOut" });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The rest of this page didn’t load. Reloading usually fixes it.");
    expect(screen.getByRole("heading", { level: 1, name: "Goodbye, Quest." })).toBeVisible();
    expect(screen.getByRole("link", { name: /^Plan Winter 2027/ })).toHaveAttribute("href", "/auth");
    // The footer and the pen marks come from the same chunk: they are simply left out.
    expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
    expect(logged).toHaveBeenCalledWith("Part of the landing page failed to load", expect.any(Error));

    await user.click(screen.getByRole("button", { name: "Reload page" }));

    expect(reloadPage).toHaveBeenCalledOnce();
  });
});
