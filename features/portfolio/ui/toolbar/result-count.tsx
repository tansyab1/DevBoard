import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { UrlState } from "../../domain/url-state";

/** As long as the command palette waits (accessibility.md §4), so that typing is not interrupted. */
const PAUSE_MS = 500;

/**
 * Says how many apps show after the owner has changed a filter, the text or the sort. The text goes away at
 * each change, so the same number is said again. Another number for another reason, such as a hidden app, is
 * not said: its toast does that.
 */
export function ResultCount({ state, count }: { state: UrlState; count: number | undefined }) {
  const t = useTranslations("overview.toolbar");
  const [said, setSaid] = useState<{ state: UrlState; count?: number }>({ state });

  useEffect(() => {
    if (count === undefined || said.state === state) return;
    const pause = setTimeout(() => setSaid({ state, count }), PAUSE_MS);
    return () => clearTimeout(pause);
  }, [state, count, said]);

  const isCurrent = said.state === state && said.count !== undefined;
  return (
    <p aria-live="polite" className="sr-only">
      {isCurrent && t("resultCount", { count: said.count ?? 0 })}
    </p>
  );
}
