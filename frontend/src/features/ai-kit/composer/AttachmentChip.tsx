import { RemoveIcon } from "@/components/common/icons";
import { Stepper } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { fileKeyOf } from "../attachments/fileRules";

/**
 * - `queued`: in the composer, removable;
 * - `uploading`: going up now;
 * - `uploaded`: already on the server (after a failed send, it will not be uploaded again);
 * - `sent`: printed under a message the student sent.
 */
export type AttachmentChipStatus = "queued" | "uploading" | "uploaded" | "sent";

export interface AttachmentChipProps {
  name: string;
  status?: AttachmentChipStatus;
  /** Shown as a remove button; leave out while the file cannot be removed. */
  onRemove?: () => void;
  className?: string;
}

/**
 * A file attached to a message (spec e, Composer; prototype `.att`): its type as a mono key, its
 * name, and remove. 36px tall, a hairline box on the card ground; under a sent message it has no
 * ground and no remove.
 */
export function AttachmentChip({ name, status = "queued", onRemove, className }: AttachmentChipProps) {
  const sent = status === "sent";
  const canRemove = onRemove !== undefined && !sent;
  return (
    <span
      className={cn(
        "inline-flex h-9 max-w-full items-center gap-2 rounded border pl-2.5 text-dense",
        sent ? "border-input bg-transparent" : "border-border bg-card",
        canRemove ? "pr-0.5" : "pr-2.5",
        className,
      )}
    >
      <span className="font-mono text-small font-medium tracking-[0.04em] text-muted-foreground">{fileKeyOf(name)}</span>
      <span className="min-w-0 max-w-60 truncate font-medium">{name}</span>
      {status === "uploading" && (
        <span className="inline-flex items-center gap-1.5 text-small text-muted-foreground">
          <Stepper />
          Uploading
        </span>
      )}
      {status === "uploaded" && <span className="text-small text-muted-foreground">Uploaded</span>}
      {canRemove && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={onRemove}>
          <RemoveIcon size={16} />
        </Button>
      )}
    </span>
  );
}
