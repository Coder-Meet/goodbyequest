import { useCallback, useMemo, useState } from "react";

export interface Disclosure {
  open: boolean;
  setOpen: (open: boolean) => void;
  onOpen: () => void;
  onClose: () => void;
  onToggle: () => void;
}

/** Open and closed state for a dialog, sheet, menu or "Show all" list, with stable handlers. */
export function useDisclosure(initiallyOpen = false): Disclosure {
  const [open, setOpen] = useState(initiallyOpen);
  const onOpen = useCallback(() => setOpen(true), []);
  const onClose = useCallback(() => setOpen(false), []);
  const onToggle = useCallback(() => setOpen((current) => !current), []);
  return useMemo(() => ({ open, setOpen, onOpen, onClose, onToggle }), [open, onOpen, onClose, onToggle]);
}
