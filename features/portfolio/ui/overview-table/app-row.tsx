import {
  CircleXIcon,
  ExternalLinkIcon,
  FolderGitIcon,
  type LucideIcon,
  PackageIcon,
} from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { memo, type ReactNode, type Ref, useId } from "react";
import { AttentionScore } from "@/components/devboard/attention-score";
import { RelativeTime } from "@/components/devboard/date-time-text";
import { FreshnessIndicator } from "@/components/devboard/freshness-indicator";
import { NeedsAttentionBadge } from "@/components/devboard/needs-attention-badge";
import { StatusBadge } from "@/components/devboard/status-badge";
import { Button } from "@/components/ui/button";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { RowActions } from "../slots/row-actions";
import type { ListFacts, OverviewApp } from "./view";

export interface AppRowProps {
  ref?: Ref<HTMLTableRowElement> | undefined;
  index: number;
  app: OverviewApp;
  facts: ListFacts;
  isDescriptionFull: boolean;
}

/** Lies over the link that covers the row. */
const ABOVE_ROW_LINK = "relative z-1";

/**
 * One app with every field of FR-5. The link of the name covers the whole row, and what else can be pressed
 * lies above it. The cells stand in the order of the columns in `table-header-row.tsx`.
 */
export const AppRow = memo(function AppRow({
  ref,
  index,
  app,
  facts,
  isDescriptionFull,
}: AppRowProps) {
  const t = useTranslations("overview.row");
  const { openIssues, pullRequestsAwaitingReview, attention } = app;
  const id = useId();
  return (
    <TableRow
      ref={ref}
      data-index={index}
      data-app={app.id}
      aria-rowindex={index + 2}
      flagged={attention.needsAttention}
      // The first cell of a flagged row would hold the link that has to cover the row.
      className="relative *:first:static"
    >
      {/* Its name is read before every other cell of the row, so it is only that of the app. */}
      <TableHead
        scope="row"
        className="font-normal"
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-more`}
      >
        <NameAndRepository app={app} id={`${id}-name`} />
        <span id={`${id}-more`} className="block">
          <Description text={app.description} isFull={isDescriptionFull} />{" "}
          {attention.needsAttention && (
            <NeedsAttentionBadge reason={attention.reason ?? ""} className="mt-1" />
          )}
        </span>
      </TableHead>
      <TableCell>
        <span className="flex flex-col items-start gap-0.5">
          <StatusBadge status={app.status} />
          <span data-layout="compact">
            <Score app={app} facts={facts} />
          </span>
          {app.statusSource === "config" && (
            <span className="text-xs text-muted-foreground">
              <span className="sr-only">{t("statusSetIn")}</span>{" "}
              <span className="font-mono">{t("configFile")}</span>
            </span>
          )}
        </span>
      </TableCell>
      <TableCell data-layout="wide">
        <Score app={app} facts={facts} highestScore={facts.highestScore} />
      </TableCell>
      <TableCell>
        <LatestRelease release={app.latestRelease} />
      </TableCell>
      <TableCell data-layout="compact" className="text-xs tabular-nums">
        <span aria-hidden="true">
          <span className="block">{t("prs", { count: pullRequestsAwaitingReview })}</span>
          <span className="block text-muted-foreground">{t("issues", { count: openIssues })}</span>
        </span>
        <span className="sr-only">
          {t("prsAndIssuesName", { prs: pullRequestsAwaitingReview, issues: openIssues })}
        </span>
      </TableCell>
      <NumberCell value={openIssues} />
      <NumberCell value={pullRequestsAwaitingReview} />
      <TableCell className="text-xs">
        <LastCommit app={app} facts={facts} />
      </TableCell>
      <TableCell>
        <div className={cn(ABOVE_ROW_LINK, "flex justify-end gap-2")}>
          <AppLinks links={app.links} />
          <RowActions app={app} />
        </div>
      </TableCell>
    </TableRow>
  );
});

/** Without `highestScore` it reads "Score 6" and has no bar. */
function Score({
  app,
  facts,
  highestScore,
}: Pick<AppRowProps, "app" | "facts"> & { highestScore?: number }) {
  return (
    <AttentionScore
      appId={app.id}
      score={app.attention.score}
      highestScore={highestScore}
      onOtherScore={facts.onOtherScore}
      className={cn(ABOVE_ROW_LINK, "-mx-1.5")}
    />
  );
}

function NameAndRepository({ app: { owner, name }, id }: { app: OverviewApp; id: string }) {
  const repository = `${owner}/${name}`;

  return (
    <span className="flex items-baseline gap-2">
      <Link
        id={id}
        href={`/apps/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`}
        prefetch={false}
        className="min-w-0 font-semibold wrap-anywhere after:absolute after:inset-0"
      >
        {name} <span className="sr-only">{repository}</span>
      </Link>
      <span
        data-layout="wide"
        aria-hidden="true"
        className="min-w-0 flex-1 basis-0 truncate font-mono text-xs text-muted-foreground"
      >
        {repository}
      </span>
    </span>
  );
}

function Description({ text, isFull }: { text: string | null; isFull: boolean }) {
  const t = useTranslations("overview.row");
  return (
    <span
      className={cn("block text-xs text-muted-foreground", isFull ? "wrap-anywhere" : "truncate")}
    >
      {text === null ? <Missing>{t("noDescription")}</Missing> : <bdi>{text}</bdi>}
    </span>
  );
}

function LatestRelease({ release }: { release: OverviewApp["latestRelease"] }) {
  const t = useTranslations("overview.row");
  if (!release) return <Missing>{t("noReleases")}</Missing>;

  return (
    <span className="text-xs">
      <span className="block font-mono wrap-anywhere">{release.tag}</span>
      <RelativeTime at={new Date(release.publishedAt)} className="text-muted-foreground" />
    </span>
  );
}

function NumberCell({ value }: { value: number }) {
  const formatter = useFormatter();
  return (
    <TableCell data-layout="wide" className="text-end tabular-nums">
      {formatter.number(value)}
    </TableCell>
  );
}

function LastCommit({ app, facts }: Pick<AppRowProps, "app" | "facts">) {
  const t = useTranslations("overview.row");
  return (
    <>
      <span className="block">
        {app.lastCommitAt ? (
          <RelativeTime at={new Date(app.lastCommitAt)} />
        ) : (
          <Missing>{t("noCommits")}</Missing>
        )}
      </span>
      <SyncState app={app} facts={facts} />
    </>
  );
}

/** The state of the sync, if the owner has to know it. The banner of the page tells of old data. */
function SyncState({ app, facts }: Pick<AppRowProps, "app" | "facts">) {
  const t = useTranslations();
  const { state } = app.freshness;
  // A failing app stays `error` in the list while it is tried again.
  if (state === "syncing" || facts.refreshingApps.has(app.id)) {
    return <FreshnessIndicator state="syncing" />;
  }
  if (state === "never") {
    // Wider than the column of the compact table.
    return <FreshnessIndicator state="never" className="h-auto whitespace-normal" />;
  }
  if (state !== "error") return null;

  const { onShowSync } = facts;
  const text = (
    <>
      <CircleXIcon aria-hidden="true" className="size-3.5" />
      {t("sync.failed")}
    </>
  );
  const look = "flex h-6 items-center gap-1 text-health-sync-error-fg";
  if (!onShowSync) return <span className={look}>{text}</span>;
  return (
    <button
      type="button"
      aria-label={t("overview.row.syncFailedName", { app: app.name })}
      onClick={() => onShowSync(app.id)}
      className={cn(look, ABOVE_ROW_LINK, "underline underline-offset-2 hover:no-underline")}
    >
      {text}
    </button>
  );
}

type LinkType = OverviewApp["links"][number]["type"];

/** The icon links, in this order. The menu has all links of the app. */
const ICON_LINKS: readonly {
  readonly types: readonly LinkType[];
  readonly name: "github" | "homepage" | "package";
  readonly icon: LucideIcon;
}[] = [
  { types: ["github"], name: "github", icon: FolderGitIcon },
  { types: ["homepage", "site"], name: "homepage", icon: ExternalLinkIcon },
  { types: ["package"], name: "package", icon: PackageIcon },
];

function AppLinks({ links }: Pick<OverviewApp, "links">) {
  return ICON_LINKS.map(({ types, name, icon }) => {
    const link = links.find(({ type, url }) => types.includes(type) && isWebAddress(url));
    return link && <IconLink key={name} name={name} icon={icon} url={link.url} />;
  });
}

function IconLink({
  name,
  icon: Icon,
  url,
}: {
  name: (typeof ICON_LINKS)[number]["name"];
  icon: LucideIcon;
  url: string;
}) {
  const t = useTranslations();
  const isRepository = name === "github";
  const target = t(isRepository ? "common.opensGithub" : "common.opensExternalSite");
  const text = `${t(`appActions.link.${name}`)} ${target}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild variant="ghost" size="icon-xs">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={text}
            data-layout={isRepository ? undefined : "wide"}
          >
            <Icon aria-hidden="true" />
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

/** The address of the live site is free text on GitHub and in `.devboard.yml`. */
const isWebAddress = (url: string): boolean =>
  URL.canParse(url) && ["https:", "http:"].includes(new URL(url).protocol);

/** "—", with what is missing for screen readers. */
function Missing({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  return (
    <>
      <span aria-hidden="true">{t("missingValue")}</span>
      <span className="sr-only">{children}</span>
    </>
  );
}
