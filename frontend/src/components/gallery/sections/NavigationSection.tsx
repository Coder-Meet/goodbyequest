import { PageHeader } from "@/components/common/PageHeader";
import { PhoneHeader, railItemClassName, RailItemContent, railSubItemClassName, RailSubList, TabBar, tabBarItemClassName } from "@/components/common/Rail";
import { ChatIcon, CoursesIcon, ScheduleIcon, SettingsIcon, UserIcon, WatchlistIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { GallerySection, Specimen } from "../Specimen";

const DESTINATIONS: readonly { label: string; short: string; icon: typeof ChatIcon; count?: string }[] = [
  { label: "AI Chat", short: "Chat", icon: ChatIcon, count: "3" },
  { label: "Schedule", short: "Schedule", icon: ScheduleIcon, count: "2" },
  { label: "Courses", short: "Courses", icon: CoursesIcon, count: "10,950" },
  { label: "Watchlist", short: "Watchlist", icon: WatchlistIcon, count: "4/5" },
  { label: "Settings", short: "Settings", icon: SettingsIcon },
];

export function NavigationSection() {
  return (
    <GallerySection id="navigation" title="Navigation" note="The rail, its chat list, the phone header and tab bar, and the page head.">
      <div className="grid grid-cols-[240px_minmax(0,1fr)] gap-8 max-lg:grid-cols-1">
        <Specimen title="Rail items" caption="40px; the current item is ink with a 4 × 20 cobalt bar. Chat history sits under AI Chat.">
          <ul className="grid border border-border bg-background py-2.5">
            {DESTINATIONS.map(({ label, icon: Icon, count }, index) => (
              <li key={label}>
                <a href={`#navigation-${index}`} aria-current={index === 0 ? "page" : undefined} className={railItemClassName}>
                  <RailItemContent icon={<Icon />} label={label} count={count} />
                </a>
                {index === 0 && (
                  <RailSubList label="Recent chats">
                    <li>
                      <a href="#navigation-new" className={railSubItemClassName}>
                        <span>+ New chat</span>
                      </a>
                    </li>
                    <li>
                      <a href="#navigation-thread" aria-current="page" className={railSubItemClassName}>
                        <span>CS 341 sections and a swap</span>
                      </a>
                    </li>
                    <li>
                      <a href="#navigation-thread-2" className={railSubItemClassName}>
                        <span>Easy breadth electives for Winter 2027</span>
                      </a>
                    </li>
                  </RailSubList>
                )}
              </li>
            ))}
          </ul>
        </Specimen>
        <div className="grid content-start gap-7">
          <Specimen title="Page head" caption="56px, closed by a hairline, the title in Bricolage 28 with its count and term on the baseline.">
            <div className="border border-border">
              <PageHeader
                className="static"
                title="Courses"
                headingLevel={2}
                aside={
                  <>
                    <span className="font-mono text-ui text-foreground tabular">10,950</span>
                    <span>Winter 2027</span>
                  </>
                }
                actions={<Button variant="secondary" size="sm">Refresh seats</Button>}
              />
            </div>
          </Specimen>
          <Specimen title="Phone header and tab bar" caption="52px header with the mark, the page’s name and the term; a 60px bar of five; the current tab carries a cobalt bar on top.">
            <div className="max-w-[390px] border border-border bg-background">
              <PhoneHeader
                className="static tablet:flex"
                title="Courses"
                term="Winter 2027"
                account={
                  <Button variant="ghost" size="icon" aria-label="Account" className="size-11">
                    <UserIcon />
                  </Button>
                }
              />
              <div className="h-24" />
              <TabBar label="Specimen tabs" className="static h-[60px] pb-0 tablet:grid">
                {DESTINATIONS.map(({ short, icon: Icon }, index) => (
                  <a key={short} href={`#navigation-tab-${index}`} aria-current={index === 2 ? "page" : undefined} className={tabBarItemClassName}>
                    <Icon />
                    {short}
                  </a>
                ))}
              </TabBar>
            </div>
          </Specimen>
        </div>
      </div>
    </GallerySection>
  );
}
