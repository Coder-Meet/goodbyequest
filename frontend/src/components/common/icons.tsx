/**
 * The 40 icons of the design (DESIGN-SPEC g). Each lives in its own module under `./icon/`, so a
 * chunk carries only the icons it draws: the first-load screens use four, and with one module for
 * all of them every icon the build used would ride in the entry chunk.
 */
export type { IconProps, IconSize } from "./icon/createIcon";

// Destinations
export { ChatIcon } from "./icon/ChatIcon";
export { ScheduleIcon } from "./icon/ScheduleIcon";
export { CoursesIcon } from "./icon/CoursesIcon";
export { WatchlistIcon } from "./icon/WatchlistIcon";
export { SettingsIcon } from "./icon/SettingsIcon";

// Finding
export { SearchIcon } from "./icon/SearchIcon";
export { FilterIcon } from "./icon/FilterIcon";
export { SortIcon } from "./icon/SortIcon";
export { DayIcon } from "./icon/DayIcon";
export { MonthIcon } from "./icon/MonthIcon";

// Status
export { BellIcon } from "./icon/BellIcon";
export { ConflictIcon } from "./icon/ConflictIcon";
export { WarningIcon } from "./icon/WarningIcon";
export { InfoIcon } from "./icon/InfoIcon";
export { ClockIcon } from "./icon/ClockIcon";

// Actions
export { AddIcon } from "./icon/AddIcon";
export { RemoveIcon } from "./icon/RemoveIcon";
export { MinusIcon } from "./icon/MinusIcon";
export { CheckIcon } from "./icon/CheckIcon";
export { SwapIcon } from "./icon/SwapIcon";
export { ExportIcon } from "./icon/ExportIcon";
export { ExternalIcon } from "./icon/ExternalIcon";
export { RefreshIcon } from "./icon/RefreshIcon";
export { EditIcon } from "./icon/EditIcon";
export { DeleteIcon } from "./icon/DeleteIcon";
export { SendIcon } from "./icon/SendIcon";

// Direction
export { ArrowRightIcon } from "./icon/ArrowRightIcon";
export { ArrowLeftIcon } from "./icon/ArrowLeftIcon";
export { ChevronDownIcon } from "./icon/ChevronDownIcon";
export { ChevronUpIcon } from "./icon/ChevronUpIcon";
export { ChevronRightIcon } from "./icon/ChevronRightIcon";
export { ChevronLeftIcon } from "./icon/ChevronLeftIcon";

// Account and theme
export { UserIcon } from "./icon/UserIcon";
export { SignoutIcon } from "./icon/SignoutIcon";
export { SunIcon } from "./icon/SunIcon";
export { MoonIcon } from "./icon/MoonIcon";
export { SystemIcon } from "./icon/SystemIcon";
export { MoreIcon } from "./icon/MoreIcon";
export { CollapseIcon } from "./icon/CollapseIcon";
export { AiIcon } from "./icon/AiIcon";
