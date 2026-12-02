import { useEffect } from "react";
import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { ChatIcon, CoursesIcon, ScheduleIcon, SettingsIcon, WatchlistIcon } from "@/components/common/icons";
import { PageHeader } from "@/components/common/PageHeader";
import {
  PhoneHeader,
  Rail,
  railBrandClassName,
  RailBrandContent,
  RailFoot,
  RailFootSection,
  railItemClassName,
  RailItemContent,
  RailNav,
  RailTerm,
  TabBar,
  tabBarItemClassName,
} from "@/components/common/Rail";
import { ThemePicker } from "@/components/common/ThemePicker";
import { BrandSection } from "./sections/BrandSection";
import { ButtonSection } from "./sections/ButtonSection";
import { ColourSection } from "./sections/ColourSection";
import { ContrastSection } from "./sections/ContrastSection";
import { IconSection } from "./sections/IconSection";
import { InputSection } from "./sections/InputSection";
import { MotionSection } from "./sections/MotionSection";
import { NavigationSection } from "./sections/NavigationSection";
import { OverlaySection } from "./sections/OverlaySection";
import { PenSection } from "./sections/PenSection";
import { RowSection } from "./sections/RowSection";
import { StateSection } from "./sections/StateSection";
import { StatusSection } from "./sections/StatusSection";
import { TypeSection } from "./sections/TypeSection";

const SECTIONS = [
  ["brand", "Brand"],
  ["colour", "Colour"],
  ["type", "Type"],
  ["pen", "The pen"],
  ["icons", "Icons"],
  ["buttons", "Buttons"],
  ["inputs", "Inputs and choices"],
  ["tags", "Tags, seats, status"],
  ["rows", "Rows"],
  ["overlays", "Dialog, sheet, toast"],
  ["states", "Loading, empty, error"],
  ["navigation", "Navigation"],
  ["motion", "Motion"],
  ["contrast", "Contrast"],
] as const;

const DESTINATIONS = [
  { label: "AI Chat", short: "Chat", to: routes.chat(), icon: ChatIcon },
  { label: "Schedule", short: "Schedule", to: routes.schedule(), icon: ScheduleIcon },
  { label: "Courses", short: "Courses", to: routes.courses(), icon: CoursesIcon },
  { label: "Watchlist", short: "Watchlist", to: routes.watchlist(), icon: WatchlistIcon },
  { label: "Settings", short: "Settings", to: routes.settings(), icon: SettingsIcon },
] as const;

/**
 * Every shared component in every state, in both themes, at any width (map 1.1, `/__gallery`; dev
 * and demo builds only). Built from the real components, so it cannot drift from them.
 */
export function Component() {
  useEffect(() => {
    document.title = "Component gallery · GoodbyeQuest";
  }, []);

  return (
    <div className="min-h-dvh max-tablet:pb-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom))] tablet:grid tablet:grid-cols-[auto_minmax(0,1fr)]">
      <Rail>
        <Link to="/" className={railBrandClassName}>
          <RailBrandContent />
        </Link>
        <RailTerm term="Winter 2027" note="The only term posted" />
        <RailNav>
          {DESTINATIONS.map(({ label, to, icon: Icon }) => (
            <li key={to}>
              <Link to={to} className={railItemClassName}>
                <RailItemContent icon={<Icon />} label={label} />
              </Link>
            </li>
          ))}
        </RailNav>
        <RailFoot>
          <RailFootSection label="Theme">
            <ThemePicker compact />
          </RailFootSection>
        </RailFoot>
      </Rail>
      <div className="min-w-0">
        <PhoneHeader title="Gallery" term="Winter 2027" />
        <PageHeader
          title="Component gallery"
          aside={<span className="max-md:hidden">The registrar’s sheet, marked up by a student</span>}
          actions={<span className="text-small text-muted-foreground max-md:hidden">Light and dark from one set of tokens</span>}
        />
        <nav
          aria-label="Gallery sections"
          className="sticky top-page-head z-[12] flex gap-3.5 overflow-x-auto border-b border-border bg-background px-margin [scrollbar-width:none] max-tablet:top-[52px]"
        >
          {SECTIONS.map(([id, name]) => (
            <a key={id} href={`#${id}`} className="flex min-h-11 shrink-0 items-center whitespace-nowrap font-medium text-muted-foreground transition-colors duration-fast ui-hover:text-foreground">
              {name}
            </a>
          ))}
        </nav>
        <main id="content" tabIndex={-1}>
          <BrandSection />
          <ColourSection />
          <TypeSection />
          <PenSection />
          <IconSection />
          <ButtonSection />
          <InputSection />
          <StatusSection />
          <RowSection />
          <OverlaySection />
          <StateSection />
          <NavigationSection />
          <MotionSection />
          <ContrastSection />
        </main>
      </div>
      <TabBar>
        {DESTINATIONS.map(({ short, to, icon: Icon }) => (
          <Link key={to} to={to} className={tabBarItemClassName}>
            <Icon />
            {short}
          </Link>
        ))}
      </TabBar>
    </div>
  );
}
