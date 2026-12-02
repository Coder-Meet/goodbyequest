import { useState } from "react";
import { PillGroup } from "@/components/common/Choices";
import { AddIcon, RemoveIcon } from "@/components/common/icons";
import { ConfirmDialog } from "@/components/states/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  dialogCloseClassName,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  dialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toastClassNames, toastIcons } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CodeText } from "@/lib/codeText";
import { notify } from "@/lib/notify";
import { GallerySection, Specimen, ThemePair } from "../Specimen";

const BREADTH = [
  { value: "all", label: "All" },
  { value: "hum", label: "Humanities" },
  { value: "soc", label: "Social Science" },
] as const;

/**
 * Schedule names at the 60-character limit, spaced and unbroken (ruling B), for toasts that name one
 * in their sentence and in a long action label: the sentence wraps, the label ends in an ellipsis.
 */
const LONG_NAMES = {
  spaced: "Winter 2027 backup plans, mostly online, with no 8:30 starts",
  unbroken: "Winter2027backupplanmostlyonlinewithno830startsxxxxxxxxxxxxx",
} as const;

const STILL_TOASTS = [
  { icon: toastIcons.success, text: "Added CS 341 LEC 003 to Plan A", action: "Undo" },
  { icon: toastIcons.warning, text: "5 messages left in this thread" },
  { icon: toastIcons.error, text: "Couldn’t turn the alert on. Nothing changed.", action: "Retry" },
] as const;

export function OverlaySection() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [breadth, setBreadth] = useState<(typeof BREADTH)[number]["value"]>("hum");

  return (
    <GallerySection id="overlays" title="Dialog, sheet, toast" note="The only shadow in the system.">
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => setDialogOpen(true)}>
          Open the dialog
        </Button>
        <Button variant="secondary" onClick={() => setConfirmOpen(true)}>
          Open the confirmation
        </Button>
        <Button variant="secondary" onClick={() => setSheetOpen(true)}>
          Open the sheet
        </Button>
        <Button variant="secondary" onClick={() => notify.success("Added CS 341 LEC 003 to Plan A", { action: { label: "Undo", onClick: () => undefined } })}>
          Show a toast
        </Button>
        <Button variant="secondary" onClick={() => notify.error("Couldn’t turn the alert on. Nothing changed.")}>
          Show an error toast
        </Button>
        {(["spaced", "unbroken"] as const).map((kind) => (
          <Button
            key={kind}
            variant="secondary"
            onClick={() => notify.success(`Removed CS 341 LEC 003 from ${LONG_NAMES[kind]}.`, { action: { label: `Open ${LONG_NAMES[kind]}`, onClick: () => undefined } })}
          >
            Show a toast with a long {kind} name
          </Button>
        ))}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              <CodeText text="Add CS 341 LEC 003 to which schedule?" />
            </DialogTitle>
            <DialogDescription>Each schedule keeps its own sections.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p>Plan A has 7 sections; Backup (mostly online) has 5.</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => setDialogOpen(false)}>Add to Plan A</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Stop watching BET 210 LEC 081?"
        confirmLabel="Stop watching"
        pendingLabel="Stopping…"
        cancelLabel="Keep watching"
        onConfirm={() => undefined}
      >
        <p>Its alert is on. Removing the section turns the alert off too, so no email will come for it.</p>
        <p className="text-muted-foreground">It frees a slot: 3 of 5 used after this.</p>
      </ConfirmDialog>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>1 filter on</SheetDescription>
          </SheetHeader>
          <div className="grid gap-4 overflow-y-auto p-4">
            <PillGroup label="Breadth" options={BREADTH} value={breadth} onChange={setBreadth} />
          </div>
          <SheetFooter>
            <Button variant="link" onClick={() => setBreadth("all")}>
              Clear all
            </Button>
            <Button className="ml-auto" onClick={() => setSheetOpen(false)}>
              Show 248 courses
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <div className="grid grid-cols-2 gap-8 max-lg:grid-cols-1">
        <Specimen title="Dialog" caption="440px, square, a 2px ink top rule; actions at the right. On phones it rises as a sheet with full-width buttons.">
          {/* The real panel, head and footer; Radix's Title and Close need an open dialog around them. */}
          <div className={dialogPanel}>
            <DialogHeader>
              <p className="text-title-3 font-semibold text-foreground">
                <CodeText text="Add CS 341 LEC 003 to which schedule?" />
              </p>
            </DialogHeader>
            <ul className="border-t border-border">
              <li className="flex min-h-12 items-center justify-between bg-primary-tint px-3 shadow-[inset_2px_0_0_hsl(var(--ring))]">
                <span className="font-medium">Plan A</span>
                <span className="text-small text-muted-foreground">7 sections</span>
              </li>
              <li className="flex min-h-12 items-center justify-between border-t border-border px-3">
                <span className="font-medium">Backup (mostly online)</span>
                <span className="text-small text-muted-foreground">5 sections</span>
              </li>
              <li className="flex min-h-12 items-center gap-2 border-t border-border px-3 font-medium">
                <AddIcon size={16} /> New schedule
              </li>
            </ul>
            <DialogFooter>
              <Button variant="secondary">Cancel</Button>
              <Button>Add to Plan A</Button>
            </DialogFooter>
            <button type="button" className={dialogCloseClassName}>
              <RemoveIcon label="Close" />
            </button>
          </div>
        </Specimen>
        <Specimen title="Toasts" caption="Ink ground, a status mark, one sentence, at most one quiet action; 4 seconds, errors stay. Top centre.">
          <ThemePair stacked>
            <ul className="grid gap-2">
              {STILL_TOASTS.map((toast) => (
                <li key={toast.text} className={toastClassNames.toast}>
                  <span className={toastClassNames.icon}>{toast.icon}</span>
                  <span className={`${toastClassNames.content} ${toastClassNames.title}`}>
                    <CodeText text={toast.text} />
                  </span>
                  {"action" in toast && <span className={toastClassNames.actionButton}>{toast.action}</span>}
                </li>
              ))}
            </ul>
          </ThemePair>
        </Specimen>
      </div>

      <Specimen title="Menus, popovers, tooltips" caption="Floats rise 4px in 200ms and leave in 120ms. Rows are 44px.">
        <TooltipProvider delayDuration={200}>
          <div className="flex flex-wrap items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">Plan A</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Schedules</DropdownMenuLabel>
                <DropdownMenuItem>
                  Plan A<DropdownMenuShortcut>7</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  Backup (mostly online)<DropdownMenuShortcut>5</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem>Rename</DropdownMenuItem>
                <DropdownMenuItem variant="destructive">Delete Plan A</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="secondary">Display</Button>
              </PopoverTrigger>
              <PopoverContent className="grid gap-2 text-dense">
                <p className="font-semibold">On each block</p>
                <p className="text-muted-foreground">The code is always printed.</p>
              </PopoverContent>
            </Popover>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Add a section">
                  <AddIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Add a section</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      </Specimen>
    </GallerySection>
  );
}
