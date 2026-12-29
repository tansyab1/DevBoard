import { SearchXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { EmptyState } from "@/components/devboard/empty-state";
import { Button } from "@/components/ui/button";
import type { UrlState } from "../../domain/url-state";

/**
 * An assumption, to be confirmed by the user: no text is approved for a heading over "No apps match …". This
 * is the one of the empty overview.
 */
const HEADING = "overview.empty.heading";

export interface NoMatchProps {
  state: UrlState;
  onClearSearch: () => void;
  onClearFilters: () => void;
}

/** In place of the list. No visible app at all is `States`. */
export function NoMatch({ state, onClearSearch, onClearFilters }: NoMatchProps) {
  const t = useTranslations();
  const heading = useId();
  const query = state.query.trim();
  const status = state.status !== "all" && t(`status.${state.status}`);

  const reason = () => {
    if (!status) return t("overview.noMatch.query", { query });
    if (query === "") return t("overview.noMatch.status", { status });
    return t("overview.noMatch.queryAndStatus", { query, status });
  };

  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} className="sr-only">
        {t("overview.apps")}
      </h2>
      <EmptyState
        icon={SearchXIcon}
        title={t(HEADING)}
        description={reason()}
        headingLevel={3}
        actions={
          <>
            {query !== "" && (
              <Button
                variant="outline"
                className="max-md:h-(--density-control-lg)"
                onClick={onClearSearch}
              >
                {t("common.clearSearch")}
              </Button>
            )}
            {status && (
              <Button
                variant="outline"
                className="max-md:h-(--density-control-lg)"
                onClick={onClearFilters}
              >
                {t("common.clearFilters")}
              </Button>
            )}
          </>
        }
      />
    </section>
  );
}
