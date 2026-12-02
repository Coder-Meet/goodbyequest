import { SendIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/**
 * The composer's Send (spec e, Composer): a 40px primary icon button, 44px on phones. While it is off
 * it looks off, never like a stop button (CH-16); the reason is printed in the composer's note, which
 * `describedBy` names.
 */
export function SendButton({ disabled, describedBy, className }: { disabled: boolean; describedBy?: string; className?: string }) {
  return (
    <Button
      type="submit"
      size="icon"
      aria-label="Send"
      aria-describedby={describedBy}
      disabled={disabled}
      className={cn("[&_svg]:size-4", className)}
    >
      <SendIcon size={16} />
    </Button>
  );
}
