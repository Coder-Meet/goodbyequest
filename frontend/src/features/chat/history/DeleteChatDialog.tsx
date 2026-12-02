import { useState } from "react";
import { userMessage, useDeleteChatThread } from "@/api";
import { ConfirmDialog } from "@/components/states/ConfirmDialog";
import { notify } from "@/lib/notify";

export interface DeleteTarget {
  id: number;
  title: string;
}

interface DeleteChatDialogProps {
  /** The chat to delete; null when the dialog is closed. */
  target: DeleteTarget | null;
  onClose: () => void;
  onDeleted: (threadId: number) => void;
}

/**
 * Deleting a chat asks first (CH-31, CH-32; map D7, BUG-16). "Chat deleted" when it went; when it
 * did not, "Failed to delete chat" with the reason, and the dialog stays for another try.
 */
export function DeleteChatDialog({ target, onClose, onDeleted }: DeleteChatDialogProps) {
  const remove = useDeleteChatThread();
  // The dialog keeps its words while it closes.
  const [shown, setShown] = useState<DeleteTarget | null>(target);
  if (target !== null && target !== shown) setShown(target);
  const title = (target ?? shown)?.title ?? "this chat";

  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Delete “${title}”?`}
      confirmLabel="Delete chat"
      pendingLabel="Deleting…"
      cancelLabel="Keep chat"
      onConfirm={async () => {
        if (target === null) return;
        try {
          await remove.mutateAsync(target.id);
        } catch (error) {
          notify.error(`Failed to delete chat. ${userMessage(error)}`);
          throw error;
        }
        notify.success("Chat deleted");
        onDeleted(target.id);
      }}
    >
      <p>Its messages are deleted for good, with any proposal in it you didn’t apply.</p>
      <p>Your schedules and watchlist are not touched.</p>
    </ConfirmDialog>
  );
}
