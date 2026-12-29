"use client";

import {
  CircleXIcon,
  ExternalLinkIcon,
  FolderGitIcon,
  GitForkIcon,
  InfoIcon,
  LinkIcon,
  type LucideIcon,
  PackageIcon,
  ScaleIcon,
  StarIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useTransition } from "react";
import { DateTimeText } from "@/components/devboard/date-time-text";
import { FreshnessIndicator } from "@/components/devboard/freshness-indicator";
import { StatusBadge } from "@/components/devboard/status-badge";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { ageText } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { githubPage } from "@/lib/github-addresses";
import { isWebAddress } from "@/lib/web-address";
import type { ShownApp, ShownLink } from "../application/get-app";

export interface AppHeaderProps {
  app: ShownApp;
  /** Refreshes the app, beside its age. */
  refresh?: ReactNode;
  /** The menu of the app, last in that line. */
  actions?: ReactNode;
  /** Syncs again, behind the reason of a failure. */
  retry?: ReactNode;
  /** What `.devboard.yml` has wrong, under the header. */
  warning?: ReactNode;
}

/** Name, state and links of one app, above its tabs (ux-spec.md S3). A field without a value is left out. */
export function AppHeader({ app, refresh, actions, retry, warning }: AppHeaderProps) {
  const t = useTranslations("sync");
  const { name, description, status, statusSource, lastCommitAt, lastSyncError } = app;
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="min-w-0 wrap-anywhere">{name}</h1>
        <span className="flex items-center gap-1">
          <StatusBadge status={status} source={statusSource} showSource />
          <StatusHelp />
        </span>
      </div>
      {description && (
        <p dir="auto" className="max-w-[72ch] text-base wrap-anywhere">
          {description}
        </p>
      )}
      <Facts app={app} />
      {/* Each date has a line of its own, so its text can become wider without moving another one. */}
      <div className="flex flex-col gap-1 text-muted-foreground">
        {lastCommitAt && <LastCommit at={new Date(lastCommitAt)} />}
        <div className="flex items-center gap-2">
          <LastSync freshness={app.freshness} />
          {refresh}
          {actions}
        </div>
      </div>
      {lastSyncError && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-health-sync-error-fg">
          {t("lastSyncFailed", { reason: t(`reason.${lastSyncError}`) })}
          {retry}
        </p>
      )}
      <Links links={app.links} />
      {warning}
    </header>
  );
}

function StatusHelp() {
  const t = useTranslations("appDetail.header");
  const status = useTranslations("status");
  // In the order in which they are tried.
  const rules = ["archived", "idea", "building", "released", "maintained"] as const;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={t("howDerived")}
          className="text-muted-foreground md:size-(--density-control-xs)"
        >
          <InfoIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent variant="help" align="start">
        <PopoverTitle>{t("howDerived")}</PopoverTitle>
        <PopoverDescription>{t("howDerivedIntro")}</PopoverDescription>
        <ol className="flex list-decimal flex-col gap-1 ps-5">
          {rules.map((rule) => (
            <li key={rule}>
              <strong className="font-medium">{status(rule)}</strong> {t(`rules.${rule}`)}
            </li>
          ))}
        </ol>
        <p>{t("overrideHint")}</p>
      </PopoverContent>
    </Popover>
  );
}

function Facts({ app: { stars, forks, licence, topics } }: Pick<AppHeaderProps, "app">) {
  const t = useTranslations("appDetail.header");
  const facts: [LucideIcon, string | null][] = [
    [StarIcon, stars === null ? null : t("stars", { count: stars })],
    [GitForkIcon, forks === null ? null : t("forks", { count: forks })],
    [ScaleIcon, licence && t("licence", { licence })],
  ];
  const known = facts.filter(([, text]) => text);
  if (known.length === 0 && topics.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {known.map(([Icon, text]) => (
        <span key={text} className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{text}</span>
        </span>
      ))}
      {topics.length > 0 && (
        <ul aria-label={t("topics")} className="flex min-w-0 flex-wrap gap-1">
          {topics.map((topic) => (
            <li key={topic} className="flex min-w-0">
              <Badge
                variant="outline"
                className="h-auto min-h-5 shrink whitespace-normal wrap-anywhere"
              >
                {topic}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A date goes to the next line as a whole, and only then breaks: with text of 200% it is wider than a phone. */
const DATE = "inline-block whitespace-normal";

/** "Last commit 23 h ago · 22 Dec 2026, 14:05 GMT+7". Its date waits for the time zone of the browser. */
function LastCommit({ at }: { at: Date }) {
  const t = useTranslations("appDetail.header");
  const time = useTranslations("time");
  const formatter = useFormatter();
  const text = t("lastCommit", { age: ageText(time, "ago", at, useServerNow()), at });
  const [before, after] = text.split(formatter.dateTime(at, "moment"));
  return (
    <p>
      {before}
      <DateTimeText at={at} className={DATE} />
      {after}
    </p>
  );
}

/** "Synced 3 min ago · 23 Dec 2026, 13:02 GMT+7". A state without an age is followed by it. */
function LastSync({ freshness: { state, lastSyncedAt } }: Pick<ShownApp, "freshness">) {
  const t = useTranslations("sync");
  const time = useTranslations("time");
  const now = useServerNow();
  const at = lastSyncedAt ? new Date(lastSyncedAt) : null;
  const hasAge = state === "fresh" || state === "stale";
  return (
    <p className="min-w-0">
      <FreshnessIndicator state={state} syncedAt={at} className="align-middle" />
      {at && (
        <>
          {!hasAge && ` ${t("synced", { age: ageText(time, "ago", at, now) })}`} ·{" "}
          <DateTimeText at={at} className={DATE} />
        </>
      )}
    </p>
  );
}

const LINK_ICONS: Partial<Record<ShownLink["type"], LucideIcon>> = {
  github: FolderGitIcon,
  package: PackageIcon,
};

function Links({ links }: Pick<ShownApp, "links">) {
  // The address of a link can be free text on GitHub and in `.devboard.yml`.
  const external = links.filter(({ url }) => isWebAddress(url));
  if (external.length === 0) return null;
  return (
    // Two columns on a phone, or one if large text leaves too little room for a word.
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(--spacing(32),40%)),1fr))] gap-2 md:flex md:flex-wrap">
      {external.map((link) => (
        <li key={`${link.type} ${link.url}`} className="flex min-w-0">
          <ExternalLink link={link} />
        </li>
      ))}
    </ul>
  );
}

function ExternalLink({ link: { type, label, url, package: found } }: { link: ShownLink }) {
  const t = useTranslations();
  const Icon = LINK_ICONS[type] ?? LinkIcon;
  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      // 44 px below 768 px (accessibility.md §2), where "Repository" has just enough room, also at 200% text. A long label wraps.
      className="h-auto min-h-(--density-control-lg) w-full shrink gap-1 px-[min(--spacing(2),4%)] py-1 whitespace-normal md:min-h-(--density-control-sm) md:gap-1.5 md:px-3.5"
    >
      <a href={url} target="_blank" rel="noopener noreferrer">
        <Icon aria-hidden="true" />
        <span className="min-w-0 wrap-anywhere">
          {found && `${t(`appDetail.packages.${found.registry}`)} `}
          {/* The label of a package is only its name. */}
          {type === "package" && !found && `${t("appActions.link.package")} `}
          <bdi>{label}</bdi>
          {found?.version && ` ${found.version}`}{" "}
          <span className="sr-only">
            {t(githubPage(url) ? "common.opensGithub" : "common.opensExternalSite")}
          </span>
        </span>
        <ExternalLinkIcon aria-hidden="true" className="text-muted-foreground" />
      </a>
    </Button>
  );
}

/** Stands for the lines that nearly every app has. */
export function AppHeaderSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <Skeleton className="h-7 w-48 max-w-full" />
      <Skeleton className="w-full max-w-[72ch]" />
      <Skeleton className="w-64 max-w-full" />
      <Skeleton className="w-80 max-w-full" />
      <Skeleton className="h-8 w-60 max-w-full" />
    </div>
  );
}

/** Stands in the place of the header and the tabs. `app` is "owner/repo" of the address. */
export function AppLoadFailed({ app }: { app: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  const hasRetried = useRef(false);

  useEffect(
    () => () => {
      // The button is gone with the alert, and the focus would go with it.
      if (hasRetried.current) document.querySelector("main")?.focus({ preventScroll: true });
    },
    [],
  );
  const retry = () => {
    hasRetried.current = true;
    startLoading(() => router.refresh());
  };

  return (
    <Alert variant="destructive" announce={false} data-slot="app-load-failed">
      <CircleXIcon aria-hidden="true" />
      <AlertDescription className="wrap-anywhere">
        {t("appDetail.header.loadFailed", { app })}
      </AlertDescription>
      <AlertActions>
        <Button variant="link" size="sm" className="px-0" loading={isLoading} onClick={retry}>
          {t("common.retry")}
        </Button>
        <Button asChild variant="link" size="sm" className="px-0">
          <Link href="/" prefetch={false}>
            {t("common.goToOverview")}
          </Link>
        </Button>
      </AlertActions>
    </Alert>
  );
}
