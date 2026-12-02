import { DisabledReason } from "@/components/common/DisabledReason";
import { AddIcon, ArrowRightIcon, BellIcon, RefreshIcon, RemoveIcon } from "@/components/common/icons";
import { Button, type ButtonProps } from "@/components/ui/button";
import { GallerySection, Specimen, SpecimenRow, ThemePair } from "../Specimen";

type Preview = "hover" | "focus" | "active";
const STATES: readonly (Preview | "rest")[] = ["rest", "hover", "focus", "active"];

function StateRow({ label, variant, children, reason, icon }: { label: string; variant: ButtonProps["variant"]; children: string; reason: string; icon?: boolean }) {
  return (
    <SpecimenRow label={label}>
      {STATES.map((state) => (
        <Button
          key={state}
          variant={variant}
          data-preview={state === "rest" ? undefined : state}
          tabIndex={-1}
          aria-label={`${children}, ${state}`}
        >
          {icon === true && <RemoveIcon />}
          {children}
        </Button>
      ))}
      <DisabledReason reason={reason}>
        <Button variant={variant} disabled>
          {icon === true && <RemoveIcon />}
          {children}
        </Button>
      </DisabledReason>
    </SpecimenRow>
  );
}

export function ButtonSection() {
  return (
    <GallerySection id="buttons" title="Buttons" note="One filled action in view. Rest, hover, focus, pressed, and disabled with its reason.">
      <ThemePair stacked>
        <div aria-hidden="true" className="grid grid-cols-[110px_minmax(0,1fr)] gap-3.5 border-b border-border pb-1 text-small text-muted-foreground max-tablet:hidden">
          <span />
          <span className="flex gap-3.5">
            {["Rest", "Hover", "Focus", "Pressed", "Disabled, with its reason"].map((state) => (
              <span key={state}>{state}</span>
            ))}
          </span>
        </div>
        <StateRow label="Primary" variant="default" reason="Already applied">
          Apply P1
        </StateRow>
        <StateRow label="Secondary" variant="secondary" reason="No courses to export">
          Export (.ics)
        </StateRow>
        <StateRow label="Destructive" variant="destructive" reason="Nothing selected" icon>
          Remove
        </StateRow>
        <StateRow label="Quiet" variant="link" reason="No filters set">
          Show all 9
        </StateRow>
      </ThemePair>
      <Specimen title="Sizes and loading" caption="40px (32 dense, 52 large), and 44px on phones. A loading button says what is happening beside the stepper.">
        <div className="flex flex-wrap items-center gap-3.5">
          <Button size="lg">
            Plan Winter 2027
            <ArrowRightIcon />
          </Button>
          <Button variant="secondary">
            <AddIcon />
            Schedule
          </Button>
          <Button variant="secondary" size="sm">
            <BellIcon />
            Watch
          </Button>
          <Button variant="ghost" size="icon" aria-label="Refresh seats">
            <RefreshIcon />
          </Button>
          <Button pending>Applying P1…</Button>
          <Button variant="secondary" pending>
            Adding…
          </Button>
        </div>
      </Specimen>
    </GallerySection>
  );
}
