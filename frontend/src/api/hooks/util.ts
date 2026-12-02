import { isApiError } from "../errors";

/** A delete whose target is already gone has done its job; a double click must not show an error. */
export async function ignoreNotFound(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    if (isApiError(error) && error.kind === "not_found") return;
    throw error;
  }
}
