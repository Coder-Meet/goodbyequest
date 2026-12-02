import type { ApiClient } from "../client";
import { termsResponseSchema } from "../schemas/terms";

/** With a token, `current_term` is the user's saved term; without one, the server default. */
export function getTerms(api: ApiClient, signal?: AbortSignal) {
  return api.request({ path: "/api/terms", schema: termsResponseSchema, signal, auth: "optional" });
}

/** Saves the term on the profile, which is the term the AI uses. */
export function selectTerm(api: ApiClient, termCode: string) {
  return api.request({ method: "POST", path: "/api/terms/select", body: { term_code: termCode }, schema: termsResponseSchema });
}
