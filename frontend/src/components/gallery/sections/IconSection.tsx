import * as Icons from "@/components/common/icons";
import { GallerySection } from "../Specimen";

/** The spec's order (g): destinations, finding, status, actions, direction, account and theme. */
const ICONS = [
  Icons.ChatIcon, Icons.ScheduleIcon, Icons.CoursesIcon, Icons.WatchlistIcon, Icons.SettingsIcon,
  Icons.SearchIcon, Icons.FilterIcon, Icons.SortIcon, Icons.DayIcon, Icons.MonthIcon,
  Icons.BellIcon, Icons.ConflictIcon, Icons.WarningIcon, Icons.InfoIcon, Icons.ClockIcon,
  Icons.AddIcon, Icons.RemoveIcon, Icons.MinusIcon, Icons.CheckIcon, Icons.SwapIcon, Icons.ExportIcon,
  Icons.ExternalIcon, Icons.RefreshIcon, Icons.EditIcon, Icons.DeleteIcon, Icons.SendIcon,
  Icons.ArrowRightIcon, Icons.ArrowLeftIcon, Icons.ChevronDownIcon, Icons.ChevronUpIcon, Icons.ChevronRightIcon, Icons.ChevronLeftIcon,
  Icons.UserIcon, Icons.SignoutIcon, Icons.SunIcon, Icons.MoonIcon, Icons.SystemIcon, Icons.MoreIcon, Icons.CollapseIcon, Icons.AiIcon,
];

/** "Icon(chevron-down)" → "chevron-down". */
const nameOf = (icon: (typeof ICONS)[number]) => icon.displayName?.slice(5, -1) ?? "";


export function IconSection() {
  return (
    <GallerySection id="icons" title="Icons" note="Cells, slots and rules: the sheet’s own pieces. 40 icons at 20 and 16px.">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] border-l border-t-2 border-border border-t-ink">
        {ICONS.map((Icon) => (
          <li key={nameOf(Icon)} className="grid grid-cols-[auto_auto] content-end justify-start gap-x-3 gap-y-2.5 border-b border-r border-border bg-card px-3 pb-2.5 pt-3.5">
            <Icon size={20} />
            <Icon size={16} />
            <span className="col-span-2 text-small text-muted-foreground">{nameOf(Icon)}</span>
          </li>
        ))}
      </ul>
      <p className="max-w-[80ch] text-small text-muted-foreground">
        An icon prefixes a word. It stands alone only in the collapsed rail and the phone tab bar, with a tooltip and an accessible name; never in a tinted
        box. Words replace glyphs that would need a legend: Alert on, Emailed 12 Nov, Attach, Refresh.
      </p>
    </GallerySection>
  );
}
