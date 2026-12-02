import { ApiError, isApiError } from "@/api";

/** A thrown value as the data layer's error, so every failure the kit handles has a kind. */
export function asApiError(error: unknown): ApiError {
  return isApiError(error) ? error : new ApiError({ kind: "contract", cause: error });
}
