"use client";

import { PanelLeftIcon } from "lucide-react";
import { Slot } from "radix-ui";
import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from "react";
import { useIsMobile, useIsRailWidth } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Sheet, SheetContent, SheetTitle } from "./sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** How the links around it are shown. */
type Place = {
  isSheet: boolean;
  /** Only the icons are visible. */
  isRail: boolean;
  onNavigate?: () => void;
};

const PlaceContext = createContext<Place>({ isSheet: false, isRail: false });

/** Ctrl B or Cmd B (accessibility.md §3). */
function useToggleShortcut(onPress: ((event: KeyboardEvent) => void) | null) {
  const isActive = onPress !== null;
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    const isShortcut =
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "b";
    if (isShortcut && !event.repeat && !event.defaultPrevented) onPress?.(event);
  });

  useEffect(() => {
    if (!isActive) return;
    const listener = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [isActive]);
}

/** Radix skips links and would focus the close button. */
function focusCurrentLink(event: Event) {
  const sheet = event.currentTarget as HTMLElement;
  const link = sheet.querySelector<HTMLElement>("a[aria-current=page]") ?? sheet.querySelector("a");
  if (!link) return;
  event.preventDefault();
  link.focus();
}

/** A dialog or sheet lies over the page. */
const isPageCovered = () => document.querySelector("[data-slot$=-overlay]") !== null;

export type SidebarProps = {
  /** Name of the navigation. */
  "aria-label": string;
  /** Names of the button at the top, and of the close button of the sheet. */
  expandLabel: string;
  collapseLabel: string;
  closeLabel: string;
  /** At the top, 32 px high: beside the names of the links, and alone in the rail. Nothing to focus. */
  logo: { open: ReactNode; rail: ReactNode };
  /** The stored choice, which the server reads. It counts only from 1024 px. */
  defaultOpen?: boolean;
  /** The owner made a new choice. The caller stores it. */
  onOpenChange?: (isOpen: boolean) => void;
  className?: string;
  /** `SidebarLink`s. */
  children: ReactNode;
};

const LIST = "flex flex-col gap-1";
/** With the padding of the sidebar, 8 px of clear space above, below and on the left. */
const LOGO = "ms-0.5 mt-0.5 mb-2 h-8 shrink-0";

/**
 * The primary navigation (design-system.md §7), as the first child of a flex row with
 * `SidebarInset` as the second. From 1024 px it is 240 px wide or, if the owner chose so, a rail of
 * 48 px. From 768 px it is always the rail, and its button opens the navigation as a sheet. Below
 * that, `BottomTabBar` takes its place.
 *
 * The style sheet decides the width, so the first paint is right at every width.
 */
export function Sidebar({
  "aria-label": name,
  expandLabel,
  collapseLabel,
  closeLabel,
  logo,
  defaultOpen = true,
  onOpenChange,
  className,
  children,
}: SidebarProps) {
  const id = useId();
  const isMobile = useIsMobile();
  const isRailWidth = useIsRailWidth();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  // Otherwise the sheet would come back when a wide window becomes narrow again.
  if (isSheetOpen && !isRailWidth) setIsSheetOpen(false);

  const isRail = isRailWidth || !isOpen;

  const toggle = () => {
    if (isRailWidth) {
      setIsSheetOpen(!isSheetOpen);
      return;
    }
    setIsOpen(!isOpen);
    onOpenChange?.(!isOpen);
  };

  useToggleShortcut(
    isMobile
      ? null
      : (event) => {
          if (!isSheetOpen && isPageCovered()) return;
          event.preventDefault();
          toggle();
        },
  );

  if (isMobile) return null;

  return (
    <>
      <nav
        id={id}
        data-slot="sidebar"
        data-state={isOpen ? "expanded" : "collapsed"}
        aria-label={name}
        className={cn(
          "group/sidebar sticky top-0 hidden h-dvh w-(--shell-rail-width) shrink-0 flex-col overflow-x-hidden overflow-y-auto border-e border-sidebar-border bg-sidebar p-1.5 text-sidebar-foreground md:flex",
          "lg:data-[state=expanded]:w-(--shell-sidebar-width)",
          className,
        )}
      >
        {/* It has the height of the top bar at every width, so nothing below it moves. */}
        <div data-slot="sidebar-logo" className={LOGO}>
          <div className="hidden lg:group-data-[state=expanded]/sidebar:block">{logo.open}</div>
          <div className="lg:group-data-[state=expanded]/sidebar:hidden">{logo.rail}</div>
        </div>
        <SidebarToggle
          label={isRail ? expandLabel : collapseLabel}
          controls={id}
          isExpanded={!isRail}
          opensSheet={isRailWidth}
          onToggle={toggle}
        />
        <PlaceContext value={{ isSheet: false, isRail }}>
          <ul className={LIST}>{children}</ul>
        </PlaceContext>
      </nav>
      <Sheet open={isSheetOpen} onOpenChange={setIsSheetOpen}>
        <SheetContent
          side="left"
          closeLabel={closeLabel}
          onOpenAutoFocus={focusCurrentLink}
          aria-describedby={undefined}
          className="gap-0 bg-sidebar p-1.5 text-sidebar-foreground md:p-1.5"
        >
          <SheetTitle className="sr-only">{name}</SheetTitle>
          {/* Beside the close button, and in the place of the logo in the rail. */}
          <div data-slot="sidebar-logo" className={LOGO}>
            {logo.open}
          </div>
          <nav aria-label={name} className="pt-1.5">
            <PlaceContext
              value={{ isSheet: true, isRail: false, onNavigate: () => setIsSheetOpen(false) }}
            >
              <ul className={LIST}>{children}</ul>
            </PlaceContext>
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
}

type SidebarToggleProps = {
  label: string;
  controls: string;
  isExpanded: boolean;
  opensSheet: boolean;
  onToggle: () => void;
};

function SidebarToggle({ label, controls, isExpanded, opensSheet, onToggle }: SidebarToggleProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    // Safari does not focus a pressed button, and the sheet returns focus to where it was.
    event.currentTarget.focus();
    onToggle();
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          data-slot="sidebar-toggle"
          aria-label={label}
          aria-expanded={isExpanded}
          aria-controls={opensSheet ? undefined : controls}
          aria-haspopup={opensSheet ? "dialog" : undefined}
          aria-keyshortcuts="Control+B Meta+B"
          onClick={handleClick}
          className="mb-1.5 hover:bg-sidebar-accent [&_svg]:size-5"
        >
          <PanelLeftIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** In the rail, the badge becomes a dot. Its text stays part of the name of the link. */
const RAIL_BADGE = {
  dot: "absolute end-1 top-1 size-2 overflow-hidden rounded-full border-4 border-sidebar-primary has-data-[slot=skeleton]:hidden",
  text: "sr-only",
};
/** With the number again in the expanded sidebar, which the style sheet knows from 1024 px on. */
const WIDE_BADGE = {
  dot: "lg:group-data-[state=expanded]/sidebar:static lg:group-data-[state=expanded]/sidebar:size-auto lg:group-data-[state=expanded]/sidebar:rounded-none lg:group-data-[state=expanded]/sidebar:border-0 lg:group-data-[state=expanded]/sidebar:has-data-[slot=skeleton]:flex",
  text: "lg:group-data-[state=expanded]/sidebar:not-sr-only",
};

export type SidebarLinkProps = ComponentProps<"a"> & {
  /** A Lucide icon. It is decorative, because the label is always part of the link. */
  icon: ReactNode;
  /** Visible name, and in the rail the name for screen readers and the tooltip. */
  label: string;
  /** A `Badge` with a text for screen readers, or a `Skeleton`. Nothing shows if it is empty. */
  badge?: ReactNode;
  isActive?: boolean;
  /** Takes the child, usually the `Link` of Next.js, as the link. It needs no content. */
  asChild?: boolean;
};

export function SidebarLink({
  icon,
  label,
  badge,
  isActive = false,
  asChild = false,
  className,
  onClick,
  children,
  ...props
}: SidebarLinkProps) {
  const { isSheet, isRail, onNavigate } = useContext(PlaceContext);
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);
  const Component = asChild ? Slot.Root : "a";

  return (
    <li>
      <Tooltip open={isTooltipOpen && isRail} onOpenChange={setIsTooltipOpen}>
        <TooltipTrigger asChild>
          <Component
            data-slot="sidebar-link"
            aria-current={isActive ? "page" : undefined}
            className={cn(
              // The icon is centred in the rail, and there the label has no room and is not visible.
              "relative flex h-(--density-control-md) items-center gap-3 overflow-hidden rounded-md px-2 text-sm font-medium",
              "transition-colors duration-(--motion-duration-instant) ease-standard hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              "aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-accent-foreground",
              // A border stays visible in forced-colours mode, a background does not.
              "aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-1.5 aria-[current=page]:before:start-0 aria-[current=page]:before:border-s-(length:--border-width-indicator) aria-[current=page]:before:border-sidebar-primary",
              className,
            )}
            {...props}
            onClick={(event: MouseEvent<HTMLAnchorElement>) => {
              onClick?.(event);
              onNavigate?.();
            }}
          >
            {asChild && <Slot.Slottable>{children}</Slot.Slottable>}
            <span aria-hidden="true" className="shrink-0 [&_svg]:size-5">
              {icon}
            </span>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {badge && (
              <span
                data-slot="sidebar-badge"
                className={cn(
                  "flex shrink-0 not-has-[>span>*]:hidden",
                  !isSheet && [RAIL_BADGE.dot, WIDE_BADGE.dot],
                )}
              >
                <span className={cn(!isSheet && [RAIL_BADGE.text, WIDE_BADGE.text])}>{badge}</span>
              </span>
            )}
          </Component>
        </TooltipTrigger>
        <TooltipContent side="right">
          {label}
          {badge}
        </TooltipContent>
      </Tooltip>
    </li>
  );
}

export type SidebarInsetProps = ComponentProps<"div">;

/** The rest of the page beside the sidebar, with the top bar and `main`. */
export function SidebarInset({ className, ...props }: SidebarInsetProps) {
  return <div data-slot="sidebar-inset" className={cn("min-w-0 flex-1", className)} {...props} />;
}
