"use client";

import { Tabs as TabsPrimitive } from "radix-ui";
import {
  type ComponentProps,
  type MouseEvent,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";

const TAB = "[role=tab]";
const ACTIVE_TAB = `${TAB}[aria-selected=true]`;
const INDICATOR = "[data-slot=tabs-indicator]";
/** Below 1, because browsers round positions inside a scrolled list. */
const FULLY_VISIBLE = 0.99;

/** Moves only the list. `scrollIntoView` would scroll the page too. */
function centreTab(list: HTMLElement, tab: HTMLElement) {
  list.scrollLeft = tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
}

/** Puts the new indicator where the old one is and lets the CSS transition bring it back. */
function slideIndicator(from: HTMLElement, to: HTMLElement) {
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  if (end.width === 0) return;

  to.style.transitionProperty = "none";
  to.style.transform = `translateX(${start.left - end.left}px) scaleX(${start.width / end.width})`;
  // Reading the layout makes the browser take this as the start of the transition.
  to.getBoundingClientRect();
  to.style.transitionProperty = "";
  to.style.transform = "";
}

/** Radix keeps the active tab to itself, so the list watches the attribute. */
function followActiveTab(list: HTMLElement) {
  const active = list.querySelector<HTMLElement>(ACTIVE_TAB);
  if (active) centreTab(list, active);

  let last = active?.querySelector<HTMLElement>(INDICATOR);
  const observer = new MutationObserver(() => {
    const tab = list.querySelector<HTMLElement>(ACTIVE_TAB);
    const next = tab?.querySelector<HTMLElement>(INDICATOR);
    if (!tab || !next || next === last) return;
    if (last) slideIndicator(last, next);
    last = next;
    centreTab(list, tab);
  });
  observer.observe(list, { subtree: true, attributeFilter: ["aria-selected"] });
  return () => observer.disconnect();
}

export type TabsProps = Omit<ComponentProps<typeof TabsPrimitive.Root>, "orientation">;

/** The arrow keys activate a tab at once. For tabs in the URL, set `value` and `onValueChange`. */
export function Tabs(props: TabsProps) {
  return <TabsPrimitive.Root data-slot="tabs" {...props} />;
}

export type TabsListProps = Omit<ComponentProps<typeof TabsPrimitive.List>, "asChild">;

/** One line that scrolls sideways. Needs an `aria-label`. */
export function TabsList({ className, children, ref, ...props }: TabsListProps) {
  const list = useRef<HTMLDivElement>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(ref, () => list.current);
  const [overflow, setOverflow] = useState({ left: false, right: false });

  useLayoutEffect(() => (list.current ? followActiveTab(list.current) : undefined), []);

  useEffect(() => {
    const tabs = list.current?.querySelectorAll(TAB);
    const first = tabs?.[0];
    const last = tabs?.[tabs.length - 1];
    if (!first || !last) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          const isHidden = intersectionRatio < FULLY_VISIBLE;
          if (target === first) setOverflow((sides) => ({ ...sides, left: isHidden }));
          if (target === last) setOverflow((sides) => ({ ...sides, right: isHidden }));
        }
      },
      { root: list.current, threshold: FULLY_VISIBLE },
    );
    observer.observe(first);
    observer.observe(last);
    return () => observer.disconnect();
  }, [children]);

  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-overflow-left={overflow.left || undefined}
      data-overflow-right={overflow.right || undefined}
      className={cn(
        // The padding leaves room for the focus outline, which the scrolling box would cut off.
        "relative flex h-(--shell-tab-list-height) items-end gap-2 border-b px-1 pb-1.5",
        "scroll-px-8 overflow-x-auto overflow-y-hidden [scrollbar-width:none]",
        "data-overflow-left:mask-l-from-90% data-overflow-right:mask-r-from-90%",
        className,
      )}
      {...props}
      ref={list}
    >
      {children}
    </TabsPrimitive.List>
  );
}

export type TabsTriggerProps = Omit<ComponentProps<typeof TabsPrimitive.Trigger>, "asChild"> & {
  /**
   * The address of the tab, if it has one. The tab is then a link: a plain click tells `onValueChange` only,
   * and one that asks for a new tab or window of the browser is left to it.
   */
  href?: string;
};

/** A press of another button than the first is none for Radix, and gives no `click`. */
const isForBrowser = ({ metaKey, ctrlKey, shiftKey, altKey }: MouseEvent) =>
  metaKey || ctrlKey || shiftKey || altKey;

/** What a link does that a button does not. Whatever is prevented here is not handled by Radix either. */
const LINK_HANDLERS = {
  // The press selects a tab. This one must not, and must not move the focus, which selects too.
  onMouseDown: (event) => {
    if (isForBrowser(event)) event.preventDefault();
  },
  onClick: (event) => {
    if (isForBrowser(event)) return;
    event.preventDefault();
    // A click without a press, as a screen reader makes it. The focus selects the tab.
    event.currentTarget.focus();
  },
  // Space would scroll the page. The tab with the focus is selected already.
  onKeyDown: (event) => {
    if (event.key === " ") event.preventDefault();
  },
} satisfies Partial<ComponentProps<typeof TabsPrimitive.Trigger>>;

export function TabsTrigger({ className, children, href, ...props }: TabsTriggerProps) {
  const content = (
    <>
      {children}
      <span
        data-slot="tabs-indicator"
        aria-hidden="true"
        // A border and not a background, because forced-colours mode removes backgrounds.
        className="invisible absolute inset-x-0 -bottom-1.5 origin-left border-b-(length:--border-width-indicator) border-primary transition-transform duration-(--motion-duration-normal) ease-standard group-aria-selected/tab:visible"
      />
    </>
  );
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "group/tab relative inline-flex h-(--density-control-sm) shrink-0 items-center gap-1.5 rounded-md px-2 whitespace-nowrap",
        "text-sm font-medium text-muted-foreground aria-selected:font-semibold aria-selected:text-foreground",
        "transition-[color] duration-(--motion-duration-instant) ease-standard not-disabled:hover:text-foreground",
        "disabled:cursor-not-allowed disabled:opacity-50",
        // The press area has the full height of the list.
        "before:absolute before:inset-x-0 before:-top-1 before:-bottom-1.5",
        className,
      )}
      {...(href !== undefined && LINK_HANDLERS)}
      {...props}
      asChild={href !== undefined}
    >
      {href === undefined ? (
        content
      ) : (
        // On a link, `type` would be the kind of the file behind it.
        <a href={href} type={undefined}>
          {content}
        </a>
      )}
    </TabsPrimitive.Trigger>
  );
}

export type TabsContentProps = ComponentProps<typeof TabsPrimitive.Content>;

/** Focusable itself, so that Tab always leads from the tab into its panel. */
export function TabsContent(props: TabsContentProps) {
  return <TabsPrimitive.Content data-slot="tabs-content" {...props} />;
}
