import { GallerySection } from "../Specimen";

const SCALE = [
  ["display-l", "font-display text-[3rem] leading-[0.95] tracking-[-0.02em]", "What’s free, and where it stops.", "Bricolage 400 · clamp(40, 5.6vw, 80) / 0.95 · landing statements, 404"],
  ["title-1", "font-display text-title-1 font-title", "CS 341 Algorithms", "Bricolage 520 · 40 / 42 (28 / 30 on phones) · chapter titles"],
  ["page title", "font-display text-page-title font-title", "Courses", "Bricolage 520 · 28 / 28 (24 on phones) · app page heads"],
  ["title-2", "text-title-2 font-medium", "9 sections", "Instrument Sans 500 · 24 / 29 · section heads"],
  ["title-3", "text-title-3 font-semibold", "Proposed changes", "Instrument Sans 600 · 18 / 24 · panel and dialog heads"],
  ["lede", "text-lede", "Search UW courses, check seat counts, and lay out your week.", "Instrument Sans 400 · 20 / 28 · one paragraph per hero"],
  ["body", "text-body", "The study of efficient algorithms and effective algorithm design techniques.", "Instrument Sans 400 · 16 / 24 · descriptions, chat, reviews"],
  ["ui", "text-ui", "Show all 9 sections", "Instrument Sans 400 and 500 · 14 / 20 · controls, rows"],
  ["dense", "text-dense", "Tue Thu · Not posted", "Instrument Sans 400 · 13 / 18 · second lines, status words"],
  ["data", "font-mono text-data tabular", "CS 341 · LEC 001 · 5607 · 10:00–11:20 · 73/81", "Geist Mono 400 to 600 · 13 / 18 tabular · codes, numbers, times"],
  ["label", "type-label", "Days and time", "Geist Mono 500 caps · 12 / 16 · column heads and keys only"],
  ["small", "text-small", "Rooms and instructors are not posted yet.", "Instrument Sans 400 · 12 / 16 · captions, notes"],
] as const;

export function TypeSection() {
  return (
    <GallerySection id="type" title="Type" note="Scale makes hierarchy; mono labels the columns. Nothing under 12px.">
      <div className="grid border-t-2 border-t-ink">
        {SCALE.map(([token, className, sample, spec]) => (
          <div key={token} className="grid grid-cols-[100px_minmax(0,1.5fr)_minmax(0,1fr)] items-baseline gap-6 border-b border-border py-3.5 max-md:grid-cols-1 max-md:gap-1.5">
            <span className="type-label">{token}</span>
            <span className={className}>{sample}</span>
            <span className="text-small text-muted-foreground">{spec}</span>
          </div>
        ))}
      </div>
      <p className="max-w-[80ch] text-small text-muted-foreground">
        Codes are always mono. Inside running text they keep the <span className="cx">.cx</span> treatment, as in "Remove{" "}
        <span className="cx">CS 479 LEC 003</span>"; time ranges use an en dash with no spaces; days are words.
      </p>
    </GallerySection>
  );
}
