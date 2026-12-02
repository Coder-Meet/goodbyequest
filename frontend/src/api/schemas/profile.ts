import { z } from "zod";

/** Body of GET and PUT /api/auth/profile. The app does not call it (map 1.5); the contract test holds its fixture to it. */
export const userProfileSchema = z.object({
  user_id: z.number().int(),
  clerk_id: z.string().nullable(),
  /**
   * The address from the sign-in token. Null for an account whose token has never carried one (the
   * reworked backend no longer stores a `<clerk id>@clerk.dev` stand-in; older rows may still hold one).
   */
  email: z.string().nullable(),
  name: z.string().nullable(),
  avatar_url: z.string().nullable(),
  program: z.string().nullable(),
  year: z.number().int().nullable(),
  subscription_tier: z.string(),
  /** Null until the user picks a term. */
  selected_term: z.string().nullable(),
});

