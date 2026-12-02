/**
 * Leaving the page (a reload, closing the tab) cuts every request still running, and a message on
 * its way then fails in the page's last moments. That failure is not the server's answer: the
 * question must stay recorded as waiting, so the next page checks its thread for the answer
 * (CH-18), and must not be put back in the box as if it had failed.
 *
 * Chrome cuts the requests when the next page starts to arrive, before `pagehide`, so the moment
 * a leave begins (`beforeunload`) is what counts. A leave can also come to nothing (a mailto: link
 * fires `beforeunload` too), so a failure in that moment is settled a little later, if the page is
 * still here; a page that did go never runs it.
 *
 * The listeners are there only while a message is on its way: a `beforeunload` listener keeps the
 * page out of Firefox's back-forward cache.
 */

/** How long after a leave began a failure is treated as caused by it. */
const LEAVE_WINDOW_MS = 5_000;
/** How long such a failure waits to see whether the page is still here. */
export const STILL_HERE_MS = 1_500;

let leaveStartedAt = Number.NEGATIVE_INFINITY;
let watching = 0;

const startLeaving = () => {
  leaveStartedAt = Date.now();
};
// A page back from the back-forward cache is running again.
const stayed = () => {
  leaveStartedAt = Number.NEGATIVE_INFINITY;
};

/** Notes a leave while a send runs. Call what it returns once that send is settled. */
export function watchForLeave(): () => void {
  watching += 1;
  if (watching === 1) {
    window.addEventListener("beforeunload", startLeaving);
    window.addEventListener("pagehide", startLeaving);
    window.addEventListener("pageshow", stayed);
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    watching -= 1;
    if (watching > 0) return;
    window.removeEventListener("beforeunload", startLeaving);
    window.removeEventListener("pagehide", startLeaving);
    window.removeEventListener("pageshow", stayed);
    stayed();
  };
}

/** Runs `settle` now, or, while the page may be on its way out, only if it is still here shortly after. */
export function unlessLeaving(settle: () => void): void {
  if (Date.now() - leaveStartedAt > LEAVE_WINDOW_MS) settle();
  else window.setTimeout(settle, STILL_HERE_MS);
}
