/** The panel's Schedule AI card, where every "Review" and "changes waiting" leads. */
export const PROPOSAL_CARD_ID = "sc-ai";

/**
 * Scrolls the proposal card into view and moves focus to it. It runs on the next frame because the
 * caller has just closed the conversation, and the card is drawn in its place only on that render.
 */
export function revealProposalCard(): void {
  requestAnimationFrame(() => {
    const card = document.getElementById(PROPOSAL_CARD_ID);
    card?.scrollIntoView({ block: "start" });
    card?.focus({ preventScroll: true });
  });
}
