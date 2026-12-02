import { ThemePicker } from "@/components/common/ThemePicker";
import { type ResolvedTheme, type ThemeChoice, useTheme } from "@/lib/theme";
import { SettingsGroup } from "./SettingsLayout";

/** What the choice does, in one line: System names what the device is set to now. */
function themeLine(choice: ThemeChoice, resolved: ResolvedTheme): string {
  if (choice === "system") return `System follows your device, which is set to ${resolved} right now. Saved on this browser.`;
  return `Always ${choice} on this browser, whatever your device is set to.`;
}

/**
 * System, Light or Dark (ST-18), through the design system's theme provider. The line is a status, so
 * a screen reader hears what a new choice means once the radio has said it is checked.
 */
export function ThemeGroup() {
  const { choice, resolved } = useTheme();
  return (
    <SettingsGroup id="theme" title="Theme">
      <div className="grid justify-items-start gap-2.5 border-t-2 border-t-ink pt-3.5">
        <ThemePicker />
        <p role="status" className="text-small text-muted-foreground">
          {themeLine(choice, resolved)}
        </p>
      </div>
    </SettingsGroup>
  );
}
