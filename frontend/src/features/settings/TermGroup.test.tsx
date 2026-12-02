import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "@/test/server";
import { TermGroup } from "./TermGroup";
import { deferred, renderInSession } from "./testing/renderInSession";

const termGroup = () => screen.getByRole("region", { name: "Academic term" });

/**
 * The term gate holds every page until the term list is in, so on the page these states pass in a
 * moment or never show; the group still draws them on its own (map 5.10).
 */
describe("TermGroup on its own (ST-05)", () => {
  it("says it is loading the terms until they arrive", async () => {
    const hold = deferred();
    server.use(http.get("*/api/terms", async () => hold.promise));
    renderInSession(<TermGroup />);
    expect(within(termGroup()).getByRole("status")).toHaveTextContent("Loading terms…");
    hold.resolve();
    expect(await within(termGroup()).findByRole("radio", { name: /^Winter 2027/ })).toHaveAttribute("aria-checked", "true");
  });

  it("shows an error with Retry in the group when the term list cannot be loaded, and loads it on Retry", async () => {
    server.use(http.get("*/api/terms", () => new HttpResponse("Internal Server Error", { status: 500 }), { once: true }));
    const { user } = renderInSession(<TermGroup />);
    expect(await within(termGroup()).findByRole("alert")).toHaveTextContent("Couldn’t load the term list.");
    expect(within(termGroup()).queryByRole("radio")).not.toBeInTheDocument();

    await user.click(within(termGroup()).getByRole("button", { name: "Retry" }));
    expect(await within(termGroup()).findByRole("radio", { name: /^Spring 2027/ })).toBeInTheDocument();
    expect(within(termGroup()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says so when no term is posted, rather than showing an empty list", async () => {
    server.use(
      http.get("*/api/terms", () =>
        HttpResponse.json({ terms: [{ term_code: "1269", label: "Fall 2026", is_default: true, is_active: false }], current_term: "1269" }),
      ),
    );
    renderInSession(<TermGroup />);
    expect(await within(termGroup()).findByText("No term is posted right now.")).toBeInTheDocument();
    expect(within(termGroup()).queryByRole("radio")).not.toBeInTheDocument();
  });
});
