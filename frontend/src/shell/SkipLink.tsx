/** The id of the shell's `<main>`, the skip link's target. The shell and its loading frame each draw one, never both. */
export const MAIN_CONTENT_ID = "main-content";

/**
 * The first stop for keyboard users (spec j): an ink tab that drops in at the top left when it gets
 * focus, and jumps past the navigation to the page. It moves focus itself instead of following the
 * "#" link, which would add a history entry.
 */
export function SkipLink({ targetId }: { targetId: string }) {
  return (
    <a
      href={`#${targetId}`}
      className="fixed -top-16 left-4 z-[100] inline-flex h-11 items-center bg-ink px-4 font-medium text-ink-foreground transition-[top] duration-base ease-settle focus-visible:top-3"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(targetId)?.focus();
      }}
    >
      Skip to content
    </a>
  );
}
