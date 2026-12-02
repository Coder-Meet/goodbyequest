import { type ThemeChoice, useTheme } from "@/lib/theme";
import { cn } from "@/lib/cn";
import { type ChoiceOption, SegmentedControl } from "./Choices";

const swatch = (ground: string) => (
  <span aria-hidden="true" className={cn("inline-block size-4 shrink-0 shadow-[inset_0_0_0_1px_hsl(var(--input))]", ground)} />
);

const OPTIONS: readonly ChoiceOption<ThemeChoice>[] = [
  { value: "system", label: "System", leading: swatch("bg-[linear-gradient(135deg,#F6F4EF_0_50%,#0E0E0D_50%_100%)]") },
  { value: "light", label: "Light", leading: swatch("bg-[#F6F4EF]") },
  { value: "dark", label: "Dark", leading: swatch("bg-[#0E0E0D]") },
];

/**
 * The theme choice, written (DESIGN-SPEC b.4): System, Light, Dark. `compact` is the rail's small
 * version; the full one, with a flat swatch of each ground, is for Settings.
 */
export function ThemePicker({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { choice, setChoice } = useTheme();
  return (
    <SegmentedControl
      label="Theme"
      value={choice}
      onChange={setChoice}
      size={compact ? "sm" : "lg"}
      options={compact ? OPTIONS.map(({ value, label }) => ({ value, label })) : OPTIONS}
      className={cn(compact && "w-full [&>*]:flex-1", !compact && "w-fit justify-self-start max-tablet:grid max-tablet:w-full max-tablet:grid-cols-3", className)}
    />
  );
}
