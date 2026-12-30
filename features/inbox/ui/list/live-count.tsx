import { useEffect, useState } from "react";
import type { InboxFilters } from "../filters/filters";

/** As long as the command palette waits (accessibility.md §4), so that quick changes are read once. */
const PAUSE_MS = 500;

/**
 * Reads what a changed filter leaves. The text goes away at each change, so the same number is read again.
 * Another number for another reason, such as a sync, is not read.
 */
export function LiveCount({ filters, text }: { filters: InboxFilters; text: string | undefined }) {
  const [said, setSaid] = useState<{ filters: InboxFilters; text?: string }>({ filters });

  useEffect(() => {
    if (text === undefined || said.filters === filters) return;
    const pause = setTimeout(() => setSaid({ filters, text }), PAUSE_MS);
    return () => clearTimeout(pause);
  }, [filters, text, said]);

  return (
    <p aria-live="polite" className="sr-only">
      {said.filters === filters && said.text}
    </p>
  );
}
