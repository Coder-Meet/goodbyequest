import { DeleteIcon } from "@/components/common/icons";
import { plainButton } from "./plainButton";
import { resetSavedDataAndReload } from "./savedData";

// The way out when a crash keeps coming back because of something saved in this browser (G-19,
// BUG-07). Shared by the full-screen crash screen and the in-shell error panel, so it uses no
// context and no design-system component.

/** What the reset clears, as the screens say it. Not the theme: `resetSavedData` keeps it. */
const WHAT_IT_CLEARS = "what this browser remembers (drafts, tour progress, schedule view settings, course colours)";

/** The crash screen's: a destructive button among its actions (DESIGN-SPEC f, States: "This page broke."). */
export function ResetSavedDataButton() {
  return (
    <button type="button" className={plainButton.destructive} onClick={resetSavedDataAndReload}>
      <DeleteIcon />
      Reset saved data
    </button>
  );
}

/** The sentence under the crash screen's actions. */
export function ResetSavedDataNote() {
  return (
    <p className="text-small text-muted-foreground">
      Reset saved data clears {WHAT_IT_CLEARS}, then reloads. It doesn’t touch your account.
    </p>
  );
}

/** The in-shell panel's: one line, for a crash that comes back after Try again. */
export function ResetSavedDataLine() {
  return (
    <p className="text-small text-muted-foreground">
      Keeps happening?{" "}
      <button type="button" className={plainButton.quiet} onClick={resetSavedDataAndReload}>
        Reset saved data
      </button>{" "}
      clears {WHAT_IT_CLEARS}, then reloads. It doesn’t touch your account.
    </p>
  );
}
