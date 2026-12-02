import { BrandLockup, BrandMark, Wordmark } from "@/components/common/BrandLockup";
import { GallerySection, Specimen } from "../Specimen";

export function BrandSection() {
  return (
    <GallerySection id="brand" title="Brand" note="The name is the joke, told once per screen.">
      <div className="grid grid-cols-3 gap-5 max-lg:grid-cols-1">
        <Specimen caption="Wordmark, outlined from Bricolage Grotesque. Unstruck everywhere at this size.">
          <div className="grid min-h-[150px] place-items-center border-t-2 border-t-ink bg-card p-6">
            <Wordmark height={30} />
          </div>
        </Specimen>
        <Specimen caption="On ink: the letters take the paper colour.">
          <div className="dark grid min-h-[150px] place-items-center bg-background p-6 text-foreground">
            <Wordmark height={30} />
          </div>
        </Specimen>
        <Specimen caption="The reduced mark at 64, 32 and 24px: the Q reversed out of ink, struck once in cobalt. 24px is the smallest.">
          <div className="flex min-h-[150px] items-end justify-center gap-6 border-t-2 border-t-ink bg-card p-6">
            <BrandMark size={64} label="GoodbyeQuest mark, 64px" />
            <BrandMark size={32} label="GoodbyeQuest mark, 32px" />
            <BrandMark size={24} label="GoodbyeQuest mark, 24px" />
          </div>
        </Specimen>
      </div>
      <Specimen title="Lockup" caption="The rail’s brand row: the 24px mark and the 17px wordmark.">
        <BrandLockup />
      </Specimen>
    </GallerySection>
  );
}
