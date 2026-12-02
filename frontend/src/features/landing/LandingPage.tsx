import "./landing.css";
import { reloadPage } from "@/app/reload";
import { SkipLink } from "@/shell/SkipLink";
import { DeferredSlot } from "./DeferredSlot";
import { Chapters, Footer } from "./sections/deferredParts";
import { Hero } from "./sections/Hero";
import { TopLine } from "./sections/TopLine";

const MAIN_ID = "main-content";

/** Shown in place of the chapters when their chunk cannot be downloaded (a new deploy, a dropped connection). */
function ChaptersFailed() {
  return (
    <div role="alert" className="lp-failed">
      <p>
        <span className="lp-failed__mark" aria-hidden="true" />
        The rest of this page didn’t load. Reloading usually fixes it.
      </p>
      <button type="button" className="lp-failed__reload" onClick={reloadPage}>
        Reload page
      </button>
    </div>
  );
}

/**
 * The landing page (DESIGN-SPEC f; FRONTEND-MAP 2.3). It makes no API calls (LA-11): everything it
 * prints is the dated snapshot in snapshot.ts. The top line and the hero are the first load; the
 * chapters, the footer and the hero's pen marks follow in a second chunk (sections/Deferred.tsx).
 */
export function Component() {
  return (
    <div className="lp">
      <SkipLink targetId={MAIN_ID} />
      <TopLine />
      <main id={MAIN_ID} tabIndex={-1}>
        <Hero />
        <DeferredSlot failed={<ChaptersFailed />}>
          <Chapters />
        </DeferredSlot>
      </main>
      <DeferredSlot>
        <Footer />
      </DeferredSlot>
    </div>
  );
}
