import { useMutation, type UseMutationResult, useQueryClient } from "@tanstack/react-query";
import { normalizeUploadedFile, type UploadedFile } from "@/domain/chat";
import { useApiClient } from "../useApiClient";
import { uploadChatFile } from "../endpoints/chat";
import type { ApiError } from "../errors";
import { scopedToQueryClient } from "../scoped";

/** Uploads by file, so sending again after a failure does not upload a file twice (CH-09). */
const uploadsByFile = scopedToQueryClient(() => new WeakMap<File, Promise<UploadedFile>>());

/**
 * Uploads one attachment (`upload` time budget). The same File object is uploaded once: a second
 * call gets the first call's result, or joins it while it is still running. A failed upload is
 * forgotten, so it can be tried again. Silent: the composer words the failure (AI-05, CH-08).
 */
export function useUploadFile(): UseMutationResult<UploadedFile, ApiError, File> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<UploadedFile, ApiError, File>({
    mutationFn: (file) => {
      const uploads = uploadsByFile(queryClient);
      const existing = uploads.get(file);
      if (existing !== undefined) return existing;
      const upload = uploadChatFile(api, file).then(normalizeUploadedFile);
      uploads.set(file, upload);
      upload.catch(() => uploads.delete(file));
      return upload;
    },
    meta: { silent: true },
  });
}
