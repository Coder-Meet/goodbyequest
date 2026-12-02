import { cn } from "@/lib/cn";
import { dropCopy } from "../copy";

/**
 * Shown over the chat or the Schedule AI panel while files are dragged over it (CH-34, AI-14).
 * Put it inside the element that has `attachments.dropZone.props` (which must be `relative`) and pass
 * `attachments.dropZone.isDragging`. It takes no pointer events, so the drop lands on the zone.
 * Keyboard and screen-reader users attach with the composer's Attach, so it is hidden from them.
 */
export function DropOverlay({ visible, className }: { visible: boolean; className?: string }) {
  if (!visible) return null;
  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 z-20 grid place-items-center bg-background/90 p-4 motion-safe:animate-rise", className)}
    >
      <div className="grid max-w-sm gap-1 border-t-2 border-ink bg-card px-6 pb-5 pt-4 text-center shadow-float">
        <p className="text-title-3">{dropCopy.title}</p>
        <p className="text-small text-muted-foreground">{dropCopy.detail}</p>
      </div>
    </div>
  );
}
