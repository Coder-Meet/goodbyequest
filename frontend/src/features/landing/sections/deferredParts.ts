import { lazy } from "react";

/**
 * One chunk, asked for once: every part shares the first request. Not only to fetch it once: Vite's
 * loader waits for a chunk's stylesheet (deferred.css) only on the first `import()` of it, and lets a
 * later `import()` resolve as soon as the script runs. With a request per part, the chapters could
 * draw before their styles had arrived, much shorter than they end up, and a link to a chapter
 * ("/#about") then jumped to where the chapter was before the styles moved it.
 */
const importDeferred = () =>
  import("./Deferred").then(({ Chapters, Footer, HeroStrike, HeroAside }) => ({ Chapters, Footer, HeroStrike, HeroAside }));
let deferred: ReturnType<typeof importDeferred> | undefined;
const loadDeferred = () => (deferred ??= importDeferred());

export const Chapters = lazy(() => loadDeferred().then((parts) => ({ default: parts.Chapters })));
export const Footer = lazy(() => loadDeferred().then((parts) => ({ default: parts.Footer })));
export const HeroStrike = lazy(() => loadDeferred().then((parts) => ({ default: parts.HeroStrike })));
export const HeroAside = lazy(() => loadDeferred().then((parts) => ({ default: parts.HeroAside })));
