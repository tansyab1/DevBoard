"use client";

import { InboxIcon, LayoutGridIcon, SettingsIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type MouseEvent, type ReactNode, useEffect, useRef } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Sidebar, SidebarInset, SidebarLink } from "@/components/ui/sidebar";
import { storeSidebarState } from "@/lib/sidebar-state";
import { BottomTabBar } from "./bottom-tab-bar";
import { Logo } from "./logo";
import { RouteProgress, useRouteChange } from "./route-progress";

const OVERVIEW = "/";
/** The primary navigation, at every width. */
const PAGES = [
  { href: OVERVIEW, name: "overview", icon: <LayoutGridIcon /> },
  { href: "/inbox", name: "inbox", icon: <InboxIcon /> },
  { href: "/settings", name: "settings", icon: <SettingsIcon /> },
] as const;
const LOGO = { open: <Logo variant="horizontal" />, rail: <Logo variant="symbol" /> };
/** S1 has a header of its own and no bars (accessibility.md §2 and §4). */
const WITHOUT_SHELL = "/onboarding";
/** `/apps/{owner}/{repo}` and its tabs. */
const APP = /^\/apps\/(?<owner>[^/]+)\/(?<repo>[^/]+)/;

const isUnder = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
const pageAt = (path: string) =>
  PAGES.find(({ href }) => (href === OVERVIEW ? path === href : isUnder(path, href)));

/** What later tasks put into the shell, one file each in `app/(owner)/_slots/`. */
export type ShellSlots = {
  /** At every width: the button of the search. */
  commandPalette: ReactNode;
  /** At every width. */
  freshness: ReactNode;
  /** The next three only from 768 px. */
  refreshAll: ReactNode;
  themeToggle: ReactNode;
  ownerMenu: ReactNode;
  /** Beside "Inbox". It is rendered in several places at once. */
  inboxBadge: ReactNode;
  /** At the start of `main`. */
  staleBanner: ReactNode;
  /** Sheets, dialogs and keys, which take no room in the page. */
  overlays: ReactNode;
};

export type AppShellProps = {
  /** The stored choice, which counts from 1024 px. */
  defaultSidebarOpen: boolean;
  slots: ShellSlots;
  /** The page, without `main`. It starts with its `h1`. */
  children: ReactNode;
};

/** Navigation, top bar and `main` around every signed-in page except S1 (ux-spec.md §5). */
export function AppShell({ defaultSidebarOpen, slots, children }: AppShellProps) {
  const t = useTranslations("shell");
  const path = usePathname();
  const { isChanging, watchLinks } = useRouteChange();
  const main = useRef<HTMLElement>(null);
  useFocusOnNewPage(path);

  if (isUnder(path, WITHOUT_SHELL)) {
    return (
      <div role="presentation" onClick={watchLinks}>
        {children}
        <RouteProgress active={isChanging} />
      </div>
    );
  }

  const active = pageAt(path)?.href;
  const items = PAGES.map(({ href, name, icon }) => ({
    href,
    label: t(name),
    icon,
    badge: name === "inbox" ? slots.inboxBadge : undefined,
  }));
  const skip = (event: MouseEvent) => {
    // The address of the overview holds its filters, so no `#main` goes into it.
    event.preventDefault();
    main.current?.focus();
  };

  return (
    // It only listens to the links inside, and Enter on a link is a click too.
    <div
      role="presentation"
      data-slot="app-shell"
      onClick={watchLinks}
      className="flex min-h-dvh pr-(--safe-right) pl-(--safe-left)"
    >
      <a
        href="#main"
        onClick={skip}
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-(--z-dropdown) focus:rounded-md focus:border focus:bg-popover focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-popover-foreground focus:shadow-2"
      >
        {t("skipToContent")}
      </a>
      <Sidebar
        aria-label={t("primaryNavigation")}
        expandLabel={t("expandNavigation")}
        collapseLabel={t("collapseNavigation")}
        closeLabel={t("closeNavigation")}
        logo={LOGO}
        defaultOpen={defaultSidebarOpen}
        onOpenChange={storeSidebarState}
      >
        {items.map(({ href, ...item }) => (
          <SidebarLink key={href} asChild isActive={href === active} {...item}>
            <Link href={href} prefetch={false} />
          </SidebarLink>
        ))}
      </Sidebar>
      <SidebarInset className="flex flex-col">
        <TopBar path={path} slots={slots} />
        <main
          id="main"
          ref={main}
          tabIndex={-1}
          aria-busy={isChanging || undefined}
          className="mx-auto w-full max-w-(--breakpoint-wide) flex-1 px-(--space-page-gutter) pt-6 pb-[calc(var(--bottom-bar)+var(--toast-inset)+var(--space-6))] focus-visible:-outline-offset-2"
        >
          {slots.staleBanner}
          {children}
        </main>
        <BottomTabBar aria-label={t("primaryNavigation")} items={items} activeHref={active} />
      </SidebarInset>
      <RouteProgress active={isChanging} />
      {slots.overlays}
    </div>
  );
}

/**
 * What is hidden below 768 px has another place there (ux-spec.md §2). The container is measured in `rem`,
 * so a larger text hides it as well before it would lie over the rest.
 */
function TopBar({ path, slots }: { path: string; slots: ShellSlots }) {
  return (
    <header
      data-slot="top-bar"
      className="@container sticky top-0 z-(--z-sticky) border-b bg-background"
    >
      <div className="mx-auto flex h-(--shell-top-bar-height) w-full max-w-(--breakpoint-wide) items-center gap-2 px-(--space-page-gutter)">
        <div className="min-w-0 flex-1">
          <PageName path={path} />
        </div>
        {slots.commandPalette}
        {slots.freshness}
        <div className="flex items-center gap-2 empty:hidden max-md:hidden @max-2xl:hidden">
          {slots.refreshAll}
          {slots.themeToggle}
          {slots.ownerMenu}
        </div>
      </div>
    </header>
  );
}

/** The name of the page, or on S3 the way to it. One line, because the bar cannot grow. */
function PageName({ path }: { path: string }) {
  const t = useTranslations("shell");
  const app = APP.exec(path)?.groups;
  const page = pageAt(path);

  if (!app) return page && <p className="truncate font-medium">{t(page.name)}</p>;
  return (
    <Breadcrumb aria-label={t("breadcrumb")}>
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="shrink-0 max-md:hidden @max-2xl:hidden">
          <BreadcrumbLink asChild>
            <Link href={OVERVIEW} prefetch={false}>
              {t("overview")}
            </Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator className="max-md:hidden @max-2xl:hidden" />
        <BreadcrumbItem>
          <BreadcrumbPage className="flex font-mono">
            {/* All apps have the same owner, so without enough room that part goes first. */}
            <span className="min-w-0 shrink-1000 truncate">{app.owner}/</span>
            <span className="min-w-0 truncate">{app.repo}</span>
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/**
 * Next.js leaves the focus where it was. After a change of the page it goes to `main`, unless the page
 * has taken it (S8), it is on a control that stays (the tabs of S3), or a sheet returns it to its button.
 */
function useFocusOnNewPage(path: string) {
  const shown = useRef(path);

  useEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    const main = document.querySelector("main");
    const focused = document.activeElement;
    const isTaken = main?.contains(focused) || focused?.matches("[data-slot=sidebar-toggle]");
    const isCovered = document.querySelector("[data-slot$=-overlay]") !== null;
    if (!isTaken && !isCovered) main?.focus({ preventScroll: true });
  }, [path]);
}
