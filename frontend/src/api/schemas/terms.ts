import { z } from "zod";

const termInfoSchema = z.object({
  term_code: z.string().min(1),
  label: z.string().min(1),
  is_default: z.boolean(),
  is_active: z.boolean(),
});

/** Body of GET /api/terms and POST /api/terms/select. */
export const termsResponseSchema = z.object({
  terms: z.array(termInfoSchema),
  /** The signed-in user's saved term; the server default for an anonymous request. */
  current_term: z.string(),
});

export type TermsResponse = z.infer<typeof termsResponseSchema>;
