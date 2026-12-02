import { createContext, useCallback, useContext, useLayoutEffect, useState } from "react";

/** Registers one strip drawn by a page; returns its release. */
type ClaimOfflineStrip = () => () => void;

/**
 * Provided by `AppShell`. The offline strip belongs under the page's own head (DESIGN-SPEC f,
 * States), which only the page can place, so pages draw it (`PageOfflineStrip`). A page that does
 * not still gets one: the shell draws its own at the top of the page area while no strip has been
 * claimed (G-26).
 */
export const OfflineStripClaimContext = createContext<ClaimOfflineStrip | null>(null);

/**
 * Tells the shell that this screen draws the offline strip itself, for as long as it is mounted.
 * A layout effect, so the shell's own strip steps aside before the first paint. Outside the shell
 * there is nothing to claim.
 */
export function useClaimOfflineStrip(): void {
  const claim = useContext(OfflineStripClaimContext);
  useLayoutEffect(() => claim?.(), [claim]);
}

/**
 * The shell's side: how many screens draw their own strip right now, and the claim it provides.
 * The shell draws the strip itself only while none does.
 */
export function useOfflineStripClaims(): { claim: ClaimOfflineStrip; claimed: boolean } {
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((count) => count + 1);
    return () => setClaims((count) => count - 1);
  }, []);
  return { claim, claimed: claims > 0 };
}
