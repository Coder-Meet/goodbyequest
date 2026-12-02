import { cn } from "@/lib/cn";
import { contrastReport } from "@/styles/contrast";
import { GallerySection } from "../Specimen";

const rows = contrastReport();
const failing = rows.filter((row) => !row.passes).length;

export function ContrastSection() {
  return (
    <GallerySection id="contrast" title="Contrast" note="Every text and control pair in both themes, measured from the token values (WCAG 2.2 AA).">
      <p className="text-body">
        <span className="font-mono tabular">{rows.length}</span> pairs, <span className="font-mono tabular">{failing}</span> failing. Text needs 4.5:1; marks,
        outlines, rings and the pen need 3:1. The same rows are written to <code className="cx">src/styles/CONTRAST.md</code>, and a test fails if any pair
        drops below its minimum.
      </p>
      <details className="group border-t-2 border-t-ink">
        <summary className="flex min-h-11 cursor-pointer list-none items-center font-medium [&::-webkit-details-marker]:hidden">Every pair</summary>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-dense">
            <thead>
              <tr className="border-b border-border text-left">
                {["Theme", "Pair", "Colours", "Ratio", "Needs"].map((head) => (
                  <th key={head} className="type-label py-2 pr-3 font-medium">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.theme}-${row.label}`} className="border-b border-rule-faint">
                  <td className="py-1.5 pr-3">{row.theme === "light" ? "Light" : "Dark"}</td>
                  <td className="py-1.5 pr-3">{row.label}</td>
                  <td className="py-1.5 pr-3 font-mono tabular">
                    <span aria-hidden="true" className="mr-1.5 inline-block size-3 align-[-1px]" style={{ background: row.fg }} />
                    {row.fg} on {row.bg}
                  </td>
                  <td className={cn("py-1.5 pr-3 font-mono tabular", !row.passes && "text-destructive")}>{row.ratio.toFixed(2)}</td>
                  <td className="py-1.5 pr-3 font-mono tabular">{row.minimum}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </GallerySection>
  );
}
