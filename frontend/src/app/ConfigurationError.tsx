import { brand } from "@/content/brand";
import { OutsideHeader } from "./OutsideHeader";

/**
 * Shown instead of the app when the build's environment variables are missing or invalid (G-20).
 * Drawn like the crash screen, outside every provider: the header, the title, and the problems as a
 * ruled list under the 2px ink rule.
 */
export function ConfigurationError({ problems }: { problems: readonly string[] }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <OutsideHeader home="document" />
      <main role="alert" className="grid w-full max-w-[760px] content-start gap-[22px] px-margin pb-16 pt-[clamp(40px,10vh,112px)]">
        <h1 className="font-display text-title-1 max-tablet:text-[1.75rem] max-tablet:leading-[1.875rem]">
          {brand.name} is not configured correctly
        </h1>
        <p className="max-w-[60ch] text-body text-muted-foreground">The app cannot start until this is fixed in its environment settings:</p>
        <ul className="border-t-2 border-t-ink bg-card">
          {problems.map((problem) => (
            <li key={problem} className="border-b border-border px-3 py-2.5 text-ui">
              {problem}
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
