"use client";

import { EyeOffIcon, PackageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ComponentType,
  memo,
  type RefObject,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { AppList } from "../overview-table/app-list";
import { useAppList } from "../overview-table/use-app-list";
import type { OverviewApp } from "../overview-table/view";
import { useHideApp } from "../use-hide-app";
import type { PaletteEntries } from "./commands";
import { LoadingRows } from "./plain-palette";
import { type Findable, rank, type Section } from "./rank";

/** The shell has read no list. The palette takes the one of the overview, or asks for it. */
const NOTHING_READ: Promise<AppList | null> = Promise.resolve(null);
/** How long the owner stops typing before a screen reader says the number of results. */
const PAUSE_MS = 500;

interface Option extends Findable {
  /** Different from that of every other option. */
  readonly id: string;
  readonly Icon: ComponentType;
  /** Of an app, whose name stands in place of the label. */
  readonly app?: OverviewApp;
  readonly onSelect: () => void;
}

export interface PaletteSearchProps extends PaletteEntries {
  query: string;
  onQueryChange: (query: string) => void;
  /** The address of the open page. */
  path: string;
  /** Leaves the page of an app and hides it. */
  onHide: (hide: () => void) => void;
}

/** The part that loads on demand. The list is in the cache of the overview, or it takes a moment. */
export function PaletteSearch(props: PaletteSearchProps) {
  return (
    <Suspense fallback={<LoadingRows />}>
      <Search {...props} />
    </Suspense>
  );
}

/** The field and the list. Focus stays in the field (accessibility.md §4, "Command palette"). */
function Search({ query, onQueryChange, ...rest }: PaletteSearchProps) {
  const t = useTranslations("palette");
  const { data, isError } = useAppList(NOTHING_READ);
  const apps = data?.apps;
  const isLoading = !apps && !isError;
  const sections = useSections(apps, query, rest);
  const options = sections.flatMap((section) => section.options);
  const active = useActiveOption(options);
  const list = useRef<HTMLDivElement>(null);
  useInView(list, active.id);

  return (
    <Command
      label={t("label")}
      shouldFilter={false}
      value={active.id}
      onValueChange={active.onChange}
    >
      <Field
        value={query}
        onValueChange={(text) => {
          active.onReset();
          onQueryChange(text);
        }}
      />
      {isError && !apps && (
        <p role="status" className="px-3 py-1.5 text-muted-foreground">
          {t("searchUnavailable")}
        </p>
      )}
      <Status query={query} count={options.length} isLoading={isLoading} />
      <CommandList ref={list} label={t("label")} aria-busy={isLoading}>
        {isLoading ? <LoadingRows /> : <CommandEmpty>{t("noResults", { query })}</CommandEmpty>}
        {sections.map(({ heading, options: found }) => (
          <CommandGroup key={heading} heading={heading}>
            {found.map((option) => (
              <OptionItem key={option.id} option={option} />
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

function useSections(
  apps: readonly OverviewApp[] | undefined,
  query: string,
  {
    pages,
    actions,
    path,
    onChoose,
    onGo,
    onHide,
  }: Omit<PaletteSearchProps, "query" | "onQueryChange">,
): readonly Section<Option>[] {
  const t = useTranslations("palette.groups");
  const tActions = useTranslations("appActions");
  const hide = useHideApp();

  // The options stay the same while the owner types, so that only those render that come or go.
  const all = useMemo<Section<Option>[]>(() => {
    const optionOf = (id: string, name: string, Icon: ComponentType, act: () => void): Option => ({
      id,
      names: [name],
      Icon,
      onSelect: () => onChoose(act),
    });
    const open = apps?.find((app) => isUnder(path, pageOf(app)));
    return [
      {
        heading: t("apps"),
        options: (apps ?? []).map((app) => ({
          id: `app:${app.id}`,
          names: [app.name, nameOf(app)],
          topics: app.topics,
          Icon: PackageIcon,
          app,
          onSelect: () => onChoose(() => onGo(pageOf(app))),
        })),
      },
      {
        heading: t("goTo"),
        options: pages.map(({ id, label, Icon, href }) =>
          optionOf(`page:${id}`, label, Icon, () => onGo(href)),
        ),
      },
      {
        heading: t("actions"),
        options: [
          ...(open
            ? [
                optionOf(
                  "action:hide",
                  tActions("hideNamed", { app: nameOf(open) }),
                  EyeOffIcon,
                  () => onHide(() => hide(open)),
                ),
              ]
            : []),
          ...actions.map(({ id, label, Icon, run }) => optionOf(`action:${id}`, label, Icon, run)),
        ],
      },
    ];
  }, [apps, pages, actions, path, onChoose, onGo, onHide, hide, t, tActions]);

  return useMemo(() => rank(all, query), [all, query]);
}

const OptionItem = memo(({ option: { id, names, Icon, app, onSelect } }: { option: Option }) => (
  <CommandItem value={id} keywords={[...names]} onSelect={onSelect}>
    <Icon />
    {app ? <AppName app={app} /> : names[0]}
  </CommandItem>
));
OptionItem.displayName = "OptionItem";

/**
 * The first option is active, also when a better one arrives late, until the owner moves to another one.
 * A new text, or the end of the chosen option, starts again at the first.
 */
function useActiveOption(options: readonly Option[]) {
  const [chosen, setChosen] = useState<string>();
  const isThere = options.some(({ id }) => id === chosen);

  return {
    id: (isThere ? chosen : options[0]?.id) ?? "",
    onChange: setChosen,
    onReset: () => setChosen(undefined),
  };
}

/**
 * Scrolls to the active option, and to the heading of its section with the first one. cmdk does it too, but
 * where the caller gives the active option, it is one step late.
 */
function useInView(list: RefObject<HTMLElement | null>, id: string): void {
  useEffect(() => {
    const option = list.current?.querySelector(`[data-value=${JSON.stringify(id)}]`);
    if (option && !option.previousElementSibling) {
      option.closest("[cmdk-group]")?.firstElementChild?.scrollIntoView({ block: "nearest" });
    }
    option?.scrollIntoView({ block: "nearest" });
  }, [list, id]);
}

function Field(props: { value: string; onValueChange: (text: string) => void }) {
  const t = useTranslations("palette");
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const { current } = field;
    const { activeElement, body } = document;
    // While the palette opens, the dialog has yet to see where the focus was, and then moves it here.
    if (activeElement !== body && !activeElement?.closest("[role=dialog]")) return;
    // This field stands in for the one in which the owner may have typed already.
    current?.focus();
    current?.setSelectionRange(current.value.length, current.value.length);
  }, []);

  return <CommandInput ref={field} placeholder={t("placeholder")} {...props} />;
}

const AppName = ({ app }: { app: OverviewApp }) => (
  <span className="min-w-0 font-mono">
    <span className="text-muted-foreground">{app.owner}/</span>
    {app.name}
  </span>
);

/** For a screen reader. Always in the page, because the text of a new region would not be read. */
function Status({ query, count, isLoading }: { query: string; count: number; isLoading: boolean }) {
  const t = useTranslations("palette");
  const now = `${count} ${query}`;
  const [settled, setSettled] = useState<string>();

  useEffect(() => {
    const timer = setTimeout(() => setSettled(now), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [now]);

  const hasPaused = query.trim() !== "" && settled === now;
  return (
    <p role="status" className="sr-only">
      {isLoading ? t("loading") : hasPaused && t("resultCount", { count })}
    </p>
  );
}

const nameOf = ({ owner, name }: OverviewApp) => `${owner}/${name}`;
const pageOf = ({ owner, name }: OverviewApp) =>
  `/apps/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

/** GitHub does not tell capitals from small letters, so an address may have others than the name. */
function isUnder(path: string, page: string): boolean {
  return `${path}/`.toLowerCase().startsWith(`${page}/`.toLowerCase());
}
