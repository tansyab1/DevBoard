import {
  CircleDotIcon,
  ExternalLinkIcon,
  GitPullRequestIcon,
  MessagesSquareIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { EmptyState } from "@/components/devboard/empty-state";
import { FirstTimeBadge } from "@/components/devboard/first-time-badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { githubPage, sharpAvatar } from "@/lib/github-addresses";
import type { AppCommunity, CommunityItem, Person, TopContributor } from "../application/community";
import { OpenedAt } from "./opened-at";

export interface CommunitySectionsProps {
  community: AppCommunity;
  /** Whether the stored number of contributors only says that there are more than can be counted. */
  hasMoreContributors: boolean;
}

const KIND_ICONS = { issue: CircleDotIcon, pull_request: GitPullRequestIcon } as const;
const STATE_VARIANTS = { open: "success", closed: "secondary", merged: "info" } as const;
const AUTHOR_SIZE = 20;
const CONTRIBUTOR_SIZE = 32;
/** With large text a badge can be wider than its row, so it breaks instead of reaching out. */
const BREAKING_BADGES =
  "**:data-[slot=badge]:h-auto **:data-[slot=badge]:min-h-5 **:data-[slot=badge]:shrink **:data-[slot=badge]:whitespace-normal";

/** Issues, pull requests and contributors of one app (ux-spec.md S3), for the server. */
export function CommunitySections({ community, hasMoreContributors }: CommunitySectionsProps) {
  const t = useTranslations("appDetail.community");
  const { isSynced, contributors, topContributors } = community;
  // A number that is not known yet gives no section, because "No contributors yet." could be wrong.
  const isRanked = isSynced && (topContributors.length > 0 || contributors === 0);

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <h2>{t("heading")}</h2>
        {isSynced ? (
          <>
            <Counts community={community} hasMoreContributors={hasMoreContributors} />
            <Activity community={community} />
          </>
        ) : (
          <NotSynced />
        )}
      </section>
      {isRanked && <Contributors people={topContributors} />}
    </div>
  );
}

/** Nothing is known of the app, so nothing here says that there are no issues. */
function NotSynced() {
  const t = useTranslations();
  return (
    <EmptyState
      compact
      icon={RefreshCwIcon}
      headingLevel={3}
      title={t("sync.never")}
      description={t("appDetail.community.empty.body")}
    />
  );
}

/** A number that GitHub has not given yet is left out. */
function Counts({ community, hasMoreContributors }: CommunitySectionsProps) {
  const t = useTranslations("appDetail.community");
  const formatter = useFormatter();
  const { openIssues, openPullRequests, contributors } = community;
  const format = (count: number | null) => (count === null ? null : formatter.number(count));
  const counts = [
    ["openIssues", format(openIssues)],
    ["openPrs", format(openPullRequests)],
    ["contributors", hasMoreContributors ? t("contributorsOverflow") : format(contributors)],
  ] as const;

  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-3">
      {counts.map(
        ([label, count]) =>
          count !== null && (
            <div key={label} className="flex min-w-0 flex-col">
              <dt className="text-sm wrap-anywhere text-muted-foreground">{t(label)}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{count}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

function Activity({ community }: Pick<CommunitySectionsProps, "community">) {
  const t = useTranslations("appDetail.community");
  const { issues, pullRequests, openIssues, openPullRequests } = community;
  if (issues.length === 0 && pullRequests.length === 0 && !openIssues) {
    return (
      <EmptyState
        compact
        icon={MessagesSquareIcon}
        headingLevel={3}
        title={t("empty.heading")}
        description={t("empty.body")}
      />
    );
  }
  return (
    <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
      <ItemList
        heading={t("recentIssues")}
        items={issues}
        // GitHub can count an issue that is not stored yet.
        empty={openIssues ? null : t("noIssues")}
      />
      <ItemList
        heading={t("recentPrs")}
        items={pullRequests}
        empty={openPullRequests ? null : t("noPrs")}
      />
    </div>
  );
}

interface ItemListProps {
  heading: string;
  items: readonly CommunityItem[];
  /** The line of an empty list, or `null` if it would not be true. */
  empty: string | null;
}

function ItemList({ heading, items, empty }: ItemListProps) {
  const id = useId();
  if (items.length === 0 && !empty) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 id={id}>{heading}</h3>
      {items.length === 0 ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : (
        <ul aria-labelledby={id} className="divide-y border-y">
          {items.map((item) => (
            <Item key={item.number} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Item({ item }: { item: CommunityItem }) {
  const t = useTranslations("appDetail.community");
  const { kind, state, author, openedAt, isFirstTimeContributor } = item;
  const KindIcon = KIND_ICONS[kind];
  return (
    <li className="flex gap-2 py-3">
      <KindIcon aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-col gap-1">
        <ItemTitle item={item} />
        <div
          className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground ${BREAKING_BADGES}`}
        >
          <Badge variant={STATE_VARIANTS[state]}>{t(`state.${state}`)}</Badge>
          <Author author={author} />
          {isFirstTimeContributor && <FirstTimeBadge />}
          <OpenedAt at={openedAt} />
        </div>
      </div>
    </li>
  );
}

/** The whole title, because it can hold any text. The number gives a link to a title that nobody can see. */
function ItemTitle({ item: { title, number, url } }: { item: CommunityItem }) {
  const t = useTranslations("common");
  const address = githubPage(url);
  const text = (
    <bdi dir="auto" className="wrap-anywhere">
      {title}
    </bdi>
  );
  const mark = <span className="font-mono text-xs text-muted-foreground">#{number}</span>;
  const className = "min-w-0 rounded-sm py-0.5 text-sm font-medium";
  if (!address) {
    return (
      <p className={className}>
        {text} {mark}
      </p>
    );
  }
  return (
    <a
      href={address}
      target="_blank"
      rel="noopener noreferrer"
      className={`${className} underline-offset-4 hover:underline`}
    >
      {text}{" "}
      <span className="inline-block whitespace-nowrap">
        {mark} <span className="sr-only">{t("opensGithub")}</span>
        <ExternalLinkIcon aria-hidden="true" className="inline size-3 text-muted-foreground" />
      </span>
    </a>
  );
}

function Author({ author }: Pick<CommunityItem, "author">) {
  const t = useTranslations("appDetail.community");
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Picture person={author} size={AUTHOR_SIZE} />
      <bdi className="min-w-0 wrap-anywhere">{author?.login ?? t("unknownAuthor")}</bdi>
    </span>
  );
}

/** Without a name of its own, because the login stands beside it. */
function Picture({ person, size }: { person: Person | null; size: 20 | 32 }) {
  return (
    <Avatar size={size}>
      <AvatarFallback name={person?.login ?? ""} />
      <AvatarImage src={sharpAvatar(person?.avatarUrl, size)} />
    </Avatar>
  );
}

function Contributors({ people }: { people: readonly TopContributor[] }) {
  const t = useTranslations("appDetail.community");
  const id = useId();
  return (
    <section className="flex flex-col gap-3">
      <h2 id={id}>{t("contributors")}</h2>
      {people.length === 0 ? (
        <p className="text-muted-foreground">{t("noContributors")}</p>
      ) : (
        // Two columns, or one if large text leaves too little room for a word.
        <ol
          aria-labelledby={id}
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(--spacing(72),40%)),1fr))] gap-x-8"
        >
          {people.map((person, index) => (
            // The place is the key: a login that was given to somebody else can be stored twice.
            <li key={index} className="flex items-center gap-3 border-b py-2">
              <Picture person={person} size={CONTRIBUTOR_SIZE} />
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
                <bdi className="min-w-0 font-medium wrap-anywhere">{person.login}</bdi>{" "}
                <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground tabular-nums md:text-sm">
                  {t("contributions", { count: person.contributions })}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
