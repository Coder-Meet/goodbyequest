import { useState } from "react";
import { Checkbox } from "@/components/common/Checkbox";
import { PillGroup, SegmentedControl, TogglePill } from "@/components/common/Choices";
import { Field } from "@/components/common/Field";
import { SearchInput } from "@/components/common/SearchInput";
import { ThemePicker } from "@/components/common/ThemePicker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { GallerySection, Specimen } from "../Specimen";

const LEVELS = [
  { value: "any", label: "Any" },
  { value: "300", label: "300+" },
  { value: "400", label: "400+" },
] as const;

const VIEWS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
] as const;

export function InputSection() {
  const [level, setLevel] = useState<(typeof LEVELS)[number]["value"]>("300");
  const [view, setView] = useState<(typeof VIEWS)[number]["value"]>("week");
  const [fit, setFit] = useState(true);
  const [offered, setOffered] = useState(true);
  const [alerts, setAlerts] = useState(false);

  return (
    <GallerySection id="inputs" title="Inputs and choices" note="Sign-in is a UW email, then a 6-digit code. Choices are written, never drawn.">
      <div className="grid grid-cols-2 gap-8 max-lg:grid-cols-1">
        <div className="grid content-start gap-4">
          <Field label="UW email" hint="We’ll email a code to this address.">
            {(control) => <Input type="email" defaultValue="x9demo@uwaterloo.ca" autoComplete="email" {...control} />}
          </Field>
          <Field label="UW email" error="Only @uwaterloo.ca email addresses are allowed.">
            {(control) => <Input type="email" defaultValue="jordan@gmail.com" {...control} />}
          </Field>
          <Field label="Disabled" hint="Enter all 6 digits first.">
            {(control) => <Input disabled defaultValue="Waiting for the email" {...control} />}
          </Field>
          {/* One box, as the sign-in page draws it (DESIGN-SPEC e, Code input): Geist Mono 20 at 0.3em, 52px tall. */}
          <Field label="6-digit code">
            {(control) => (
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                defaultValue="4810"
                className="h-[52px] max-w-[220px] font-mono text-[1.25rem] tracking-[0.3em]"
                {...control}
              />
            )}
          </Field>
          <Field label="Message">{(control) => <Textarea placeholder="Ask about courses, sections, professors or your week." {...control} />}</Field>
        </div>
        <div className="grid content-start gap-4">
          <SearchInput aria-label="Search courses" placeholder="Search by code, title or description. Try cs135." shortcut="/" />
          <Field label="Schedule">
            {(control) => (
              <Select defaultValue="plan-a">
                <SelectTrigger id={control.id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="plan-a">Plan A</SelectItem>
                  <SelectItem value="backup">Backup (mostly online)</SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
          <div className="flex items-center gap-1.5">
            <span className="text-small font-medium">Proposed changes (2)</span>
            <span className="text-small text-muted-foreground">to</span>
            <Select defaultValue="plan-a">
              <SelectTrigger variant="bare" aria-label="Schedule to change">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="plan-a">Plan A</SelectItem>
                <SelectItem value="backup">Backup (mostly online)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <PillGroup label="Level" options={LEVELS} value={level} onChange={setLevel} />
          <div className="flex flex-wrap items-center gap-4">
            <Checkbox label="Offered this term" checked={offered} onChange={(event) => setOffered(event.target.checked)} />
            <Checkbox label="Show rooms" />
            <TogglePill pressed={fit} onPressedChange={setFit}>
              Fit to my classes
            </TogglePill>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <SegmentedControl label="View" options={VIEWS} value={view} onChange={setView} />
            <ThemePicker compact className="w-auto" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Switch aria-label="Email alerts" checked={alerts} onCheckedChange={setAlerts} />
            <span className="text-small text-muted-foreground">A switch, written as Off / On, keeps role="switch".</span>
          </div>
          <Specimen title="Tabs" caption="The ink rule travels to the chosen tab in 200ms. No numbers in tabs.">
            <Tabs defaultValue="sections">
              <TabsList aria-label="Course">
                <TabsTrigger value="sections">Sections</TabsTrigger>
                <TabsTrigger value="reviews">Reviews</TabsTrigger>
                <TabsTrigger value="professors">Professors</TabsTrigger>
              </TabsList>
              <TabsContent value="sections" className="text-small text-muted-foreground">
                Nine sections in Winter 2027.
              </TabsContent>
              <TabsContent value="reviews" className="text-small text-muted-foreground">
                737 reviews on UW Flow.
              </TabsContent>
              <TabsContent value="professors" className="text-small text-muted-foreground">
                Four professors have taught it.
              </TabsContent>
            </Tabs>
          </Specimen>
        </div>
      </div>
      <Specimen title="Theme picker" caption="Settings' version: three words, each with a flat swatch of its ground. System follows the device.">
        <ThemePicker />
      </Specimen>
    </GallerySection>
  );
}
