import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/cn";
import { mergeRefs } from "@/lib/mergeRefs";

/**
 * Tabs (DESIGN-SPEC e, Tabs): 44px items 24px apart, 14/500 in the secondary ink; the current one in
 * ink with a 2px ink rule under it that travels to the next tab in 200ms. No numbers in tabs.
 */
const Tabs = TabsPrimitive.Root;

interface Indicator {
  left: number;
  width: number;
}

/** Where the rule under the current tab goes: measured, and measured again when the tab or the size changes. */
function useActiveTabIndicator(list: HTMLElement | null): Indicator | null {
  const [indicator, setIndicator] = React.useState<Indicator | null>(null);

  React.useLayoutEffect(() => {
    if (list === null) return;
    const measure = () => {
      const active = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      setIndicator(active === null ? null : { left: active.offsetLeft, width: active.offsetWidth });
    };
    measure();
    const mutations = new MutationObserver(measure);
    mutations.observe(list, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resizes?.observe(list);
    return () => {
      mutations.disconnect();
      resizes?.disconnect();
    };
  }, [list]);

  return indicator;
}

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, children, ...props }, ref) => {
  const [list, setList] = React.useState<HTMLDivElement | null>(null);
  const indicator = useActiveTabIndicator(list);
  // A new callback ref each render would be detached and attached again every time.
  const listRef = React.useMemo(() => mergeRefs(ref, setList), [ref]);
  return (
    <TabsPrimitive.List
      ref={listRef}
      className={cn("relative flex gap-6 overflow-x-auto border-b border-border [scrollbar-width:none]", className)}
      {...props}
    >
      {children}
      {indicator !== null && (
        <span
          aria-hidden="true"
          data-tab-indicator=""
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-ink transition-[transform,width] duration-base ease-travel"
          style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }}
        />
      )}
    </TabsPrimitive.List>
  );
});
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap text-ui font-medium text-muted-foreground transition-colors duration-fast",
      "ui-hover:text-foreground data-[state=active]:text-foreground disabled:cursor-not-allowed disabled:text-subtle",
      "focus-visible:outline-offset-[-2px]",
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => <TabsPrimitive.Content ref={ref} className={cn("mt-4", className)} {...props} />);
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent };
