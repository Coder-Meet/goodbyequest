import { describe, expect, it } from "vitest";
import selectResponse from "@/demo/fixtures/authed/terms-select-response.json";
import publicTerms from "@/demo/fixtures/public/terms.json";
import { termsResponseSchema } from "./terms";

describe("termsResponseSchema", () => {
  it("parses the response captured from production", () => {
    expect(termsResponseSchema.parse(publicTerms)).toEqual(publicTerms);
  });

  it("parses the POST /api/terms/select response", () => {
    expect(termsResponseSchema.safeParse(selectResponse).success).toBe(true);
  });

  it("strips fields it does not know", () => {
    const parsed = termsResponseSchema.parse({ ...publicTerms, added_later: true });
    expect(parsed).not.toHaveProperty("added_later");
  });

  it.each([
    ["no current term", { terms: publicTerms.terms }],
    ["a term without a label", { terms: [{ term_code: "1271", is_default: true, is_active: true }], current_term: "1271" }],
    ["a numeric term code", { terms: [{ term_code: 1271, label: "W", is_default: true, is_active: true }], current_term: "1271" }],
    ["an error body", { detail: "Not Found" }],
  ])("rejects %s", (_name, body) => {
    expect(termsResponseSchema.safeParse(body).success).toBe(false);
  });
});
