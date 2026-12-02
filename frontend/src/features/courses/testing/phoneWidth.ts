/** Makes the explorer take its phone layout in jsdom. Only tests import this. */
import { onTestFinished } from "vitest";

const PHONE_QUERY = /max-width:\s*767px/;

/** `matchMedia` answers yes to the phone's width query (and no to every other) for the rest of the test. */
export function setPhoneWidth(): void {
  const original = window.matchMedia.bind(window);
  window.matchMedia = (query: string): MediaQueryList => ({ ...original(query), matches: PHONE_QUERY.test(query), media: query });
  onTestFinished(() => {
    window.matchMedia = original;
  });
}
