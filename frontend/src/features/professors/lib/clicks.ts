/** The parts of a click that say how it was made; a React or a DOM mouse event has them. */
type ClickKeys = Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

/** A plain left click, which the page handles itself; anything else (a new tab, a new window) is the browser's. */
export const isPlainClick = (event: ClickKeys): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
