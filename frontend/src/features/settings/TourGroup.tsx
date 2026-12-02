import { Button } from "@/components/ui/button";
import { replayTour } from "@/features/tour";
import { SettingsGroup, SettingsRow, SettingsSheet } from "./SettingsLayout";

/** "Replay tour" (ST-15): the tour itself opens its first card, says so and takes the student to AI Chat. */
export function TourGroup() {
  return (
    <SettingsGroup id="tour" title="Tour">
      <SettingsSheet>
        <SettingsRow
          label="Product tour"
          action={
            <Button variant="secondary" size="sm" onClick={() => replayTour()}>
              Replay tour
            </Button>
          }
        >
          Six short cards over the app, starting on AI Chat. Skip any time.
        </SettingsRow>
      </SettingsSheet>
    </SettingsGroup>
  );
}
