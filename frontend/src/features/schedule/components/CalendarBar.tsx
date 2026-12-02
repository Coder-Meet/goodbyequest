import { useState } from "react";
import { Checkbox } from "@/components/common/Checkbox";
import { SegmentedControl } from "@/components/common/Choices";
import { ChevronLeftIcon, ChevronRightIcon, RemoveIcon, SettingsIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ViewMode } from "../lib/calendar";
import { type BlockLabels, type DaysChoice, END_HOURS, hourLabel, START_HOURS, validHours, type ViewSettings } from "../lib/view";

const VIEWS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
] as const;

const STEP_NAMES: Readonly<Record<ViewMode, string>> = { day: "day", week: "week", month: "month" };

export interface CalendarBarProps {
  view: ViewMode;
  /** What back and forward move by: the view's own step, or a week for the phone's day agenda. */
  step: ViewMode;
  label: string;
  /** "Week 1 · classes run Jan 11 to Apr 12". */
  note: string | null;
  showToday: boolean;
  onStep: (direction: 1 | -1) => void;
  onToday: () => void;
  onView: (view: ViewMode) => void;
  settings: ViewSettings;
  onSettings: (change: Partial<ViewSettings>) => void;
}

/**
 * The calendar bar (SC-16, SC-17, SC-30; spec f): back and forward by the view's step, the range,
 * the term week, Today when the view has left it, Day / Week / Month, and the days, hours and labels.
 */
export function CalendarBar({ view, step, label, note, showToday, onStep, onToday, onView, settings, onSettings }: CalendarBarProps) {
  return (
    <div className="sc-bar">
      <div className="sc-bar__nav">
        <Button variant="ghost" size="icon" onClick={() => onStep(-1)} aria-label={`Previous ${STEP_NAMES[step]}`}>
          <ChevronLeftIcon size={16} />
        </Button>
        <Button variant="ghost" size="icon" onClick={() => onStep(1)} aria-label={`Next ${STEP_NAMES[step]}`}>
          <ChevronRightIcon size={16} />
        </Button>
        <h2 className="ml-1.5 whitespace-nowrap text-body font-medium" aria-live="polite">
          {label}
        </h2>
        {note !== null && <span className="ml-3 text-small text-muted-foreground max-tablet:hidden">{note}</span>}
        {showToday && (
          <Button variant="link" className="sc-bar__today" onClick={onToday}>
            Today
          </Button>
        )}
      </div>
      <div className="sc-bar__view">
        <SegmentedControl label="View" options={VIEWS} value={view} onChange={onView} className="max-tablet:flex-1 max-tablet:[&>button]:flex-1" />
        <DisplaySettings settings={settings} onSettings={onSettings} />
      </div>
    </div>
  );
}

const DAYS: readonly { value: DaysChoice; label: string }[] = [
  { value: "weekdays", label: "Mon to Fri" },
  { value: "monToSat", label: "Mon to Sat" },
  { value: "everyDay", label: "Every day" },
];

const LABELS: readonly { key: keyof BlockLabels; label: string }[] = [
  { key: "section", label: "Section" },
  { key: "time", label: "Time" },
  { key: "seats", label: "Seats" },
  { key: "room", label: "Room" },
  { key: "instructor", label: "Instructor" },
];

/** Days, hours and labels (SC-30, SC-31; spec f `?state=display`). Every choice keeps a working grid. */
function DisplaySettings({ settings, onSettings }: { settings: ViewSettings; onSettings: (change: Partial<ViewSettings>) => void }) {
  const [open, setOpen] = useState(false);
  const setHours = (from: number, to: number) => onSettings({ hours: validHours({ from, to }) });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Days, hours and labels">
          <SettingsIcon size={16} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-[min(360px,calc(100vw-32px))] gap-2.5" aria-labelledby="sc-display-h">
        <div className="flex items-center justify-between gap-2">
          <h3 id="sc-display-h" className="text-ui font-semibold">
            Days, hours and labels
          </h3>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setOpen(false)}>
            <RemoveIcon size={16} />
          </Button>
        </div>
        <div className="grid gap-1.5 border-b border-border pb-2.5">
          <span className="text-dense font-medium">Days</span>
          <SegmentedControl label="Days" options={DAYS} value={settings.days} onChange={(days) => onSettings({ days })} />
        </div>
        <div className="grid gap-1.5 border-b border-border pb-2.5">
          <span id="sc-hours" className="text-dense font-medium">
            Hours
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            <Select value={String(settings.hours.from)} onValueChange={(value) => setHours(Number(value), settings.hours.to)}>
              <SelectTrigger className="w-24" aria-label="From">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {START_HOURS.map((hour) => (
                  <SelectItem key={hour} value={String(hour)} disabled={hour >= settings.hours.to}>
                    {hourLabel(hour)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-muted-foreground">to</span>
            <Select value={String(settings.hours.to)} onValueChange={(value) => setHours(settings.hours.from, Number(value))}>
              <SelectTrigger className="w-28" aria-label="To">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {END_HOURS.map((hour) => (
                  <SelectItem key={hour} value={String(hour)} disabled={hour <= settings.hours.from}>
                    {hourLabel(hour)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Checkbox label="Fit to my classes" checked={settings.fit} onChange={(event) => onSettings({ fit: event.target.checked })} />
        </div>
        <fieldset className="grid gap-1.5 border-b border-border pb-2.5">
          <legend className="pb-1.5 text-dense font-medium">On each block</legend>
          <div className="flex flex-wrap gap-x-4">
            {LABELS.map(({ key, label }) => (
              <Checkbox key={key} label={label} checked={settings.labels[key]} onChange={(event) => onSettings({ labels: { ...settings.labels, [key]: event.target.checked } })} />
            ))}
          </div>
        </fieldset>
        <p className="text-small text-muted-foreground">
          The code is always printed; a room or an instructor only once UW posts one. A class on Saturday or Sunday adds that day by itself.
        </p>
      </PopoverContent>
    </Popover>
  );
}
