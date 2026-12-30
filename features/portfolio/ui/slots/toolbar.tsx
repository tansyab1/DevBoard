import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useRef } from "react";
import { SORTS } from "../../domain/url-state";
import type { OverviewApp, OverviewView } from "../overview-table/view";
import { ChoiceSelect } from "../toolbar/choice-select";
import { ListLook, useListLook } from "../toolbar/list-look";
import { NoMatch } from "../toolbar/no-match";
import { ResultCount } from "../toolbar/result-count";
import { SearchField } from "../toolbar/search-field";
import { selectApps } from "../toolbar/select-apps";
import { StatusFilter } from "../toolbar/status-filter";
import { useFocusHandover } from "../toolbar/use-focus-handover";
import { useUrlState } from "../toolbar/use-url-state";

export interface ToolbarProps {
  /** Every visible app in the default order, or nothing while they load. */
  apps?: readonly OverviewApp[];
  /** Draws the list. If no app matches, the toolbar shows its own text and does not call it. */
  children: (view: OverviewView) => ReactNode;
}

/** Search, filters, sort, "Full descriptions" and the choice between table and cards. */
export function Toolbar({ apps, children }: ToolbarProps): ReactNode {
  const t = useTranslations("overview");
  const { state, store } = useUrlState();
  const look = useListLook();
  const fieldRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  useFocusHandover(toolbarRef);
  const shown = useMemo(() => selectApps(apps ?? [], state), [apps, state]);

  // The button that was pressed goes with the text around it.
  const focusField = () => fieldRef.current?.focus();
  const clearSearch = () => {
    store.type("");
    store.flush();
    focusField();
  };
  const clearFilters = () => {
    store.choose({ status: "all" });
    focusField();
  };

  return (
    <>
      <div
        ref={toolbarRef}
        className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-x-4"
      >
        <SearchField
          fieldRef={fieldRef}
          query={state.query}
          onType={store.type}
          onLeave={store.flush}
        />
        <StatusFilter
          apps={apps}
          status={state.status}
          onChoose={(status) => store.choose({ status })}
        />
        {/* The chip "Needs attention" follows the filters (T-074). */}
        <ChoiceSelect
          label={t("toolbar.sort")}
          value={state.sort}
          choices={SORTS.map((value) => ({ value, label: t(`sort.${value}`) }))}
          onChoose={(sort) => store.choose({ sort })}
        />
        <ListLook {...look} />
        <ResultCount state={state} count={apps && shown.length} />
      </div>
      {apps && shown.length === 0 ? (
        <NoMatch state={state} onClearSearch={clearSearch} onClearFilters={clearFilters} />
      ) : (
        children({
          apps: shown,
          sort: state.sort,
          onSort: (sort) => store.choose({ sort }),
          areDescriptionsFull: look.areDescriptionsFull,
          layout: look.layout,
        })
      )}
    </>
  );
}
