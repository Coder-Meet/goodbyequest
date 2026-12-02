import { z } from "zod";

/**
 * A key the backend model declares optional and nullable. Real responses always carry the key,
 * but the hand-written fixtures (and anything stored by an older client) sometimes leave it out.
 * Both read as null, so callers see one shape.
 */
export function nullableKey<Schema extends z.ZodTypeAny>(schema: Schema) {
  return schema.nullish().transform((value): z.output<Schema> | null => value ?? null);
}

/**
 * A key that says something only sometimes. The backend's models send it as null when there is
 * nothing to say (`str | None = None` under a response model); older answers left it out. Both
 * read as absent, so the domain sees one shape: the value or `undefined`.
 */
export function optionalKey<Schema extends z.ZodTypeAny>(schema: Schema) {
  return schema.nullish().transform((value): z.output<Schema> | undefined => value ?? undefined);
}

/**
 * How an AI turn ended (the reworked backend's `status`): "ok" when the model answered;
 * "step_limit" with an answer that stopped early; "timeout" and "error" with a sentence the server
 * wrote instead of an answer; "not_ready" while the agent is still loading (nothing is stored). An
 * answer from before the backend sent it was an answer. A status this client does not know reads
 * as a failed turn: every one the backend has added so far describes a turn the model did not
 * finish, and an apology shown as an answer is the bug this field exists to prevent.
 */
const TURN_STATUSES = ["ok", "timeout", "step_limit", "error", "not_ready"] as const;
export type ApiTurnStatus = (typeof TURN_STATUSES)[number];
export const turnStatusSchema = z
  .enum(TURN_STATUSES)
  .optional()
  .catch("error")
  .transform((status): ApiTurnStatus => status ?? "ok");

const validationIssueSchema = z.object({
  loc: z.array(z.union([z.string(), z.number()])),
  msg: z.string(),
  type: z.string(),
});

/** AI limits and `term_mismatch`: a machine-readable code plus a sentence, and extra fields per code. */
const codedDetailSchema = z.object({ error: z.string(), message: z.string() }).passthrough();

/**
 * Every handled backend error is `{detail}`, in one of three shapes: a sentence, a coded object,
 * or FastAPI's list of validation problems. Unhandled errors are plain text and match nothing here.
 */
export const errorBodySchema = z.object({
  detail: z.union([z.string(), codedDetailSchema, z.array(validationIssueSchema)]),
});

/** Body of every DELETE. */
export const deletedResponseSchema = z.object({ deleted: z.boolean() });
