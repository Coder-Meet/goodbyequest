import type { ApiClient } from "../client";
import { professorDetailResponseSchema } from "../schemas/professors";
import { idSegment } from "./paths";

export function getProfessor(api: ApiClient, professorId: number, signal?: AbortSignal) {
  return api.request({
    path: `/api/professors/${idSegment(professorId)}`,
    schema: professorDetailResponseSchema,
    signal,
    auth: "none",
  });
}
