import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { type AppStatus, StatusBadge } from "@/components/devboard/status-badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AppRows, useRowFocus } from "./app-rows";
import { type Listed, Section } from "./section";

const PAGE_SIZE = 20;
const LONGEST_QUERY = 100;

export interface VisibleApp {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  readonly status: AppStatus;
}

export interface VisibleAppsProps<App extends VisibleApp> {
  readonly apps: Listed<App>;
  readonly search: (apps: readonly App[], query: string) => readonly App[];
  readonly onHide: (app: App) => void;
  /** An app that "Undo" has just brought back. */
  readonly restored?: { readonly id: string; readonly onFocused: () => void } | undefined;
  /** The way to more apps, for when none is visible. */
  readonly importHref: string;
}

/** The apps that DevBoard shows and syncs, each with "Hide" (R-007). */
export function VisibleApps<App extends VisibleApp>({
  apps: { items, ...state },
  search,
  onHide,
  restored,
  importHref,
}: VisibleAppsProps<App>) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const [wantedPage, setWantedPage] = useState(0);
  const searchId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  const found = search(items ?? [], query);
  const keys = found.map(({ id }) => id);
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  // Hiding the last app of a page leaves it.
  const page = Math.min(wantedPage, pages - 1);
  const { region, focusRow, leaveRow } = useRowFocus(keys, heading);

  const back = restored && items?.some(({ id }) => id === restored.id) ? restored : undefined;
  const [shownBack, setShownBack] = useState<string>();
  if (back?.id !== shownBack) {
    setShownBack(back?.id);
    // A search can leave it out.
    if (back && keys.includes(back.id))
      setWantedPage(Math.floor(keys.indexOf(back.id) / PAGE_SIZE));
  }
  useEffect(() => {
    if (!back) return;
    focusRow(back.id);
    back.onFocused();
  });

  const hide = (app: App) => {
    leaveRow(app.id);
    onHide(app);
  };

  return (
    <Section
      title={t("settings.apps.visible")}
      count={items?.length}
      headingRef={heading}
      state={state}
    >
      {(headingId) =>
        items?.length === 0 ? (
          <div className="grid justify-items-start gap-3">
            <p>{t("settings.apps.noVisible")}</p>
            <Button
              asChild
              variant="outline"
              className="h-auto min-h-(--density-control-md) shrink py-1 text-center whitespace-normal max-md:px-2"
            >
              <a href={importHref}>{t("common.importRepositories")}</a>
            </Button>
          </div>
        ) : (
          <div ref={region} className="grid gap-4">
            <div className="grid gap-2 md:max-w-80">
              <Label htmlFor={searchId}>{t("settings.apps.find")}</Label>
              <SearchInput
                id={searchId}
                value={query}
                onValueChange={(text) => {
                  setQuery(text);
                  setWantedPage(0);
                }}
                maxLength={LONGEST_QUERY}
                clearLabel={t("common.clearSearch")}
                autoComplete="off"
                spellCheck={false}
                className="max-md:[&_input]:h-(--density-control-lg)"
              />
            </div>
            <p role="status" className="wrap-anywhere empty:hidden">
              {found.length === 0 && t("settings.apps.noMatch", { query: query.trim() })}
            </p>
            {found.length > 0 && (
              <AppRows
                labelledBy={headingId}
                columns={{
                  app: t("settings.apps.app"),
                  detail: t("settings.apps.status"),
                  actions: t("settings.apps.action"),
                }}
                rows={found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((app) => {
                  const name = `${app.owner}/${app.name}`;
                  return {
                    key: app.id,
                    name,
                    detail: <StatusBadge status={app.status} />,
                    actions: (
                      <Button
                        variant="outline"
                        size="xs"
                        aria-label={t("appActions.hideNamed", { app: name })}
                        onClick={() => hide(app)}
                      >
                        {t("settings.apps.hide")}
                      </Button>
                    ),
                  };
                })}
              />
            )}
            {pages > 1 && <Pages page={page} pages={pages} onPage={setWantedPage} />}
          </div>
        )
      }
    </Section>
  );
}

interface PagesProps {
  readonly page: number;
  readonly pages: number;
  readonly onPage: (page: number) => void;
}

function Pages({ page, pages, onPage }: PagesProps) {
  const t = useTranslations("settings.apps");
  const size =
    "max-md:h-auto max-md:min-h-(--density-control-lg) max-md:shrink max-md:whitespace-normal";

  return (
    <nav
      aria-label={t("pagination")}
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
    >
      <p role="status" className="text-muted-foreground tabular-nums">
        {t("page", { page: page + 1, total: pages })}
      </p>
      {/* A button that cannot go on keeps the focus. */}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className={size}
          aria-disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          {t("previousPage")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className={size}
          aria-disabled={page === pages - 1}
          onClick={() => onPage(page + 1)}
        >
          {t("nextPage")}
        </Button>
      </div>
    </nav>
  );
}
