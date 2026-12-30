"use client";

import {
  CircleDotIcon,
  ExternalLinkIcon,
  GitPullRequestIcon,
  HourglassIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, MouseEvent, ReactElement } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ageText } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { githubPage, sharpAvatar } from "@/lib/github-addresses";
import { cn } from "@/lib/utils";
import type { components } from "@/platform/http/api-types.gen";
import { DateTimeText } from "./date-time-text";
import { FirstTimeBadge } from "./first-time-badge";

export type InboxItemData = components["schemas"]["InboxItem"];

export interface InboxItemProps extends Omit<ComponentProps<"li">, "children"> {
  item: InboxItemData;
  /** Reports that GitHub was opened, by the title or by the button. The links work without it. */
  onOpen?: (id: string) => void;
  /** Without it there is no button to dismiss the item. */
  onDismiss?: (id: string) => void;
  /** Without it there is no button to restore a dismissed item. */
  onRestore?: (id: string) => void;
  /** Fades the row out. The list removes it afterwards and moves the focus. */
  isLeaving?: boolean;
}

const KIND_ICONS = { issue: CircleDotIcon, pull_request: GitPullRequestIcon } as const;

const AVATAR_SIZE = 20;
/** 44 px below 768 px and 32 px from there on (accessibility.md §2). */
const ICON_BUTTON = "size-(--density-control-lg) md:size-(--density-control-sm)";
/** `button` of the middle mouse button, which opens a link in the background. */
const MIDDLE_BUTTON = 1;

/**
 * One issue or pull request that waits for the owner, as a row of a `ul`.
 *
 * Below 768 px the waiting time and the buttons are the first line, and the title has the full width of
 * the second. The meta line wraps and the row grows; only the title is cut.
 *
 * With an address that is not on GitHub, the title is plain text and there is no button to open it.
 */
export function InboxItem({
  item,
  onOpen,
  onDismiss,
  onRestore,
  isLeaving = false,
  className,
  ...props
}: InboxItemProps) {
  const t = useTranslations("inbox");
  const KindIcon = KIND_ICONS[item.kind];
  const name = `${item.app.name} #${item.number}`;
  const address = githubPage(item.url);
  const openLink = address !== null && {
    href: address,
    target: "_blank",
    rel: "noopener noreferrer",
    onClick: () => onOpen?.(item.id),
    onAuxClick: (event: MouseEvent) => {
      if (event.button === MIDDLE_BUTTON) onOpen?.(item.id);
    },
  };

  return (
    <li
      data-slot="inbox-item"
      {...props}
      className={cn(
        "flex min-h-14 flex-wrap items-center gap-x-2 rounded-lg border bg-card p-3",
        "md:grid md:grid-cols-[auto_minmax(0,1fr)_auto_auto] md:rounded-none md:border-x-0 md:border-t-0 md:bg-transparent md:px-2",
        "hover:bg-muted/50 has-focus-visible:bg-muted/50",
        "transition-opacity duration-(--motion-duration-fast) ease-standard",
        isLeaving && "opacity-0",
        className,
      )}
    >
      <span className="order-1 -mt-2 text-muted-foreground md:mt-0 md:col-start-1 md:row-start-1">
        <KindIcon aria-hidden="true" className="size-4" />
        <span className="sr-only">{t(`type.${item.kind}`)}</span>
      </span>
      <Title item={item} link={openLink} />
      <Meta item={item} />
      <WaitingTime
        since={new Date(item.waitingSince)}
        isLate={item.isOverThreshold && !item.isDismissed}
      />
      <div className="order-3 -mt-2 -me-2 ms-auto flex md:col-start-4 md:row-start-1 md:m-0 md:gap-1">
        {openLink && (
          <IconAction tip={t("openOnGithub")}>
            <Button asChild variant="ghost" size="icon-lg" className={ICON_BUTTON}>
              <a {...openLink} aria-label={t("openNamed", { item: name })}>
                <ExternalLinkIcon aria-hidden="true" />
              </a>
            </Button>
          </IconAction>
        )}
        {item.isDismissed
          ? onRestore && (
              <IconAction tip={t("restore")}>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  className={ICON_BUTTON}
                  aria-label={t("restoreNamed", { item: name })}
                  onClick={() => onRestore(item.id)}
                >
                  <RotateCcwIcon aria-hidden="true" />
                </Button>
              </IconAction>
            )
          : onDismiss && (
              <IconAction tip={t("dismiss")}>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  className={ICON_BUTTON}
                  aria-label={t("dismissNamed", { item: name })}
                  onClick={() => onDismiss(item.id)}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </IconAction>
            )}
      </div>
    </li>
  );
}

function Title({ item, link }: { item: InboxItemData; link: ComponentProps<"a"> | false }) {
  const t = useTranslations("common");
  const className = cn(
    "flex min-w-0 rounded-sm py-0.5 text-sm font-medium",
    item.isDismissed && "text-muted-foreground",
  );
  const title = (
    // Its own direction decides on which side a long title is cut.
    <span dir="auto" className="truncate">
      {item.title}
    </span>
  );

  return (
    <div className="order-4 flex min-w-0 basis-full items-center gap-2 md:col-start-2 md:row-start-1">
      {link ? (
        <a
          {...link}
          data-slot="inbox-item-title"
          className={cn(className, "underline-offset-4 hover:underline")}
        >
          {title} <span className="sr-only">{t("opensGithub")}</span>
        </a>
      ) : (
        <span data-slot="inbox-item-title" className={className}>
          {title}
        </span>
      )}
      <span className="shrink-0 font-mono text-xs text-muted-foreground">#{item.number}</span>
    </div>
  );
}

function Meta({ item }: { item: InboxItemData }) {
  const t = useTranslations("inbox");
  const contributor = useTranslations("contributor");
  const login = item.author?.login ?? contributor("ghost");

  return (
    <div
      className={cn(
        "order-5 mt-1 flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground",
        "md:col-span-3 md:col-start-2 md:row-start-2",
        // With large text a badge can be wider than the row, so it breaks instead of reaching out.
        "**:data-[slot=badge]:h-auto **:data-[slot=badge]:min-h-5 **:data-[slot=badge]:shrink **:data-[slot=badge]:whitespace-normal",
      )}
    >
      <bdi className={cn("min-w-0 wrap-anywhere", !item.isDismissed && "text-foreground")}>
        {item.app.name}
      </bdi>
      <span className="flex min-w-0 items-center gap-1.5">
        <Avatar size={AVATAR_SIZE}>
          <AvatarFallback name={item.author ? login : ""} />
          <AvatarImage src={sharpAvatar(item.author?.avatarUrl, AVATAR_SIZE)} />
        </Avatar>
        <bdi className="min-w-0 wrap-anywhere">{login}</bdi>
      </span>
      {item.isFirstTimeContributor && <FirstTimeBadge />}
      {item.isDismissed && <Badge variant="secondary">{t("dismissed")}</Badge>}
      <span>
        {t.rich("since", {
          // With large text a date can be wider than the row.
          date: () => (
            <DateTimeText at={new Date(item.waitingSince)} className="whitespace-normal" />
          ),
        })}
      </span>
    </div>
  );
}

function WaitingTime({ since, isLate }: { since: Date; isLate: boolean }) {
  const t = useTranslations("time");
  const now = useServerNow();

  return (
    <span
      className={cn(
        "order-2 -mt-2 flex min-w-0 items-center gap-1 text-sm tabular-nums md:col-start-3 md:row-start-1 md:ms-2 md:mt-0",
        isLate ? "font-medium text-warning-foreground" : "text-muted-foreground",
      )}
    >
      {isLate && <HourglassIcon aria-hidden="true" className="size-4 shrink-0" />}
      <span aria-hidden="true">{t("waiting", { duration: ageText(t, "short", since, now) })}</span>
      <span className="sr-only">{t("waiting", { duration: ageText(t, "long", since, now) })}</span>
    </span>
  );
}

function IconAction({ tip, children }: { tip: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}
