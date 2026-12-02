import { brand } from "@/content/brand";

// The design-system marks the first-chunk screens need, drawn the same way as their originals
// (`Wordmark` and `BrandMark` in `@/components/common/BrandLockup`, `Stepper` in
// `@/components/states/Stepper`) but without `cn`, which would bring tailwind-merge into the first
// load (see plainButton.ts). WP-04B's notes ask WP-01 to make the originals free of it, so these can go.

/** Width over height of the wordmark's outline (public/brand/wordmark.svg). */
const WORDMARK_RATIO = 5788 / 859;

/** The unstruck wordmark, in the theme's ink (DESIGN-SPEC k). */
export function PlainWordmark({ height }: { height: number }) {
  return (
    <span
      role="img"
      aria-label={brand.name}
      className="inline-block shrink-0 bg-foreground [mask:url('/brand/wordmark.svg')_center/contain_no-repeat]"
      style={{ height, width: height * WORDMARK_RATIO }}
    />
  );
}

/** The reduced mark: the Q out of an ink square, struck in cobalt. Decorative. */
export function PlainBrandMark({ size }: { size: number }) {
  return (
    <span aria-hidden="true" className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <span className="absolute inset-0 bg-ink [mask:url('/brand/mark-ground.svg')_center/contain_no-repeat]" />
      <span className="absolute inset-0 bg-[#2F55E8] [mask:url('/brand/mark-strike.svg')_center/contain_no-repeat]" />
    </span>
  );
}

/** The three-slot stepper (styled by `.stepper` in base.css). Always beside words that say what is loading. */
export function PlainStepper() {
  return (
    <span aria-hidden="true" className="stepper">
      <i />
      <i />
      <i />
    </span>
  );
}
