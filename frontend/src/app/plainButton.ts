// The screens in the first chunk (the crash screen, the loaders, the public 404) draw the spec's
// buttons (DESIGN-SPEC e, Button) from these class lists instead of importing
// `@/components/ui/button`: its `cn` would bring tailwind-merge, about 13 kB gzipped, into the first
// load of every page, and a crash screen should not depend on the code that may have crashed. The
// tokens and states are the same as the design-system button's.

// Without `cn` nothing can drop a conflicting class, so no class here is ever set twice on one
// button: the box (border, radius, height) and the colours belong to the variants alone.
const shared =
  "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap text-ui font-medium leading-none transition-[background-color,border-color,color,transform] duration-fast ease-settle [&_svg]:size-4 [&_svg]:shrink-0";

/** 40px tall (44 on phones, through the `--control` token), with a 1px border, pressed to 0.97. */
const boxed = `${shared} h-control rounded border px-4 ui-active:scale-[0.97]`;

/** The arrow of a "go" button moves 3px on hover (spec h). */
const movingArrow =
  "[&_svg[data-icon=arrow-right]]:transition-transform [&_svg[data-icon=arrow-right]]:duration-base [&_svg[data-icon=arrow-right]]:ease-settle ui-hover:[&_svg[data-icon=arrow-right]]:translate-x-[3px]";

const primaryFill = "border-transparent bg-primary text-primary-foreground ui-hover:bg-primary-hover ui-active:bg-primary-press";

export const plainButton = {
  /** The one cobalt fill in view. */
  primary: `${boxed} gap-2 ${primaryFill}`,
  /** A primary that leads somewhere, with its arrow 14px after the words ("Go to AI Chat →"). */
  go: `${boxed} gap-3.5 ${primaryFill} ${movingArrow}`,
  secondary: `${boxed} gap-2 border-input bg-card text-foreground ui-hover:border-input-hover ui-hover:bg-muted ui-active:bg-border`,
  /** A removal that cannot be undone ("Reset saved data"). */
  destructive: `${boxed} gap-2 border-destructive-mark bg-card text-destructive ui-hover:bg-destructive-tint`,
  /** An underlined word with no box; 44px to tap on phones through `hit-44`. */
  quiet: `${shared} hit-44 min-h-6 gap-1.5 underline decoration-1 underline-offset-[3px] [text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)] ui-hover:text-link ui-hover:[text-decoration-color:currentColor]`,
} as const;
