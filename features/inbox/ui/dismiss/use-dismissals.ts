import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type Dispatch, type SetStateAction, useCallback, useMemo, useState } from "react";
import type { InboxItemData } from "@/components/devboard/inbox-item";
import { toast } from "@/components/ui/sonner";
import { ApiError } from "@/platform/http/client";
import { parseFilters } from "../filters/filters";
import { INBOX_ITEMS } from "../list/waiting-count";
import { type Change, findItem, showDismissal } from "./dismissal-cache";
import { DISMISSAL, sendDismissal } from "./send-dismissal";

/** What a row needs to be dismissed or restored (`InboxItem`). */
export interface Dismissals {
  onDismiss?: (id: string) => void;
  onRestore?: (id: string) => void;
  /** The rows that fade out. */
  leaving: ReadonlySet<string>;
}

/** `motion.duration.fast`, the time of the fade of `InboxItem`. */
const FADE_MS = 150;

/**
 * Dismisses an item at once, with "Undo" for 10 seconds, and restores it (R-029). It works on when the list
 * that called it is gone. The focus moves with the row that leaves: see `useListFocus`.
 */
export function useDismissals(): Dismissals {
  const client = useQueryClient();
  const t = useTranslations("inbox.toast");
  const common = useTranslations("common");
  const problem = useTranslations("problem");
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const page = useMemo(
    () => ({ client, t, common, problem, setLeaving }),
    [client, t, common, problem],
  );

  const onDismiss = useCallback((id: string) => start(page, id, true), [page]);
  const onRestore = useCallback((id: string) => start(page, id, false), [page]);
  return { onDismiss, onRestore, leaving };
}

interface Page {
  readonly client: QueryClient;
  readonly t: ReturnType<typeof useTranslations<"inbox.toast">>;
  readonly common: ReturnType<typeof useTranslations<"common">>;
  readonly problem: ReturnType<typeof useTranslations<"problem">>;
  readonly setLeaving: Dispatch<SetStateAction<ReadonlySet<string>>>;
}

function start(page: Page, id: string, isDismissed: boolean): void {
  const item = findItem(page.client, id);
  if (!item || item.isDismissed === isDismissed) return;
  const progress = progressOf(page.client, item);
  // A second press while the row fades out.
  if (progress.newest?.isDismissed === isDismissed) return;
  // The server may have said something else since the last time.
  if (!progress.newest) progress.isShownDismissed = item.isDismissed;
  void run(page, { item, isDismissed });
}

async function run(page: Page, change: Change): Promise<void> {
  const { client, t, common, problem } = page;
  const { item, isDismissed } = change;
  const progress = progressOf(client, item);
  progress.newest = change;
  progress.failed = undefined;
  const isNewest = () => progress.newest === change;

  const undo = {
    label: common("undo"),
    onClick: () => void run(page, { item, isDismissed: false }),
  };
  say(
    progress,
    isDismissed ? toast.success(t("dismissed"), { action: undo }) : toast.success(t("restored")),
  );

  const answer = sendDismissal(client, change);
  if (isDismissed && hasFade()) await fade(page, item.id);
  // "Undo" can be quicker than the fade.
  if (isNewest()) await show(client, progress, change);

  const error = await answer;
  // A newer request for this item says how it ends. Without a session, the page is being left.
  if (!isNewest() || isAnswer(error, "unauthenticated")) return;
  if (isAnswer(error, "not_found")) {
    // The item is gone, so there is nothing to undo or to repeat.
    say(progress, undefined);
  } else if (error) {
    await show(client, progress, { item, isDismissed: !isDismissed });
    const failure = t(isDismissed ? "dismissFailed" : "restoreFailed");
    const retry = { label: common("retry"), onClick: () => void run(page, change) };
    say(
      progress,
      toast.error(
        isAnswer(error, "rate_limited") ? `${failure} ${problem("rate_limited")}` : failure,
        {
          action: retry,
        },
      ),
    );
    progress.failed = change;
  }
  if (isNewest()) progress.newest = undefined;
  // While another item is on its way, the server could still give it as it was.
  if (client.isMutating({ mutationKey: DISMISSAL }) > 0) return;
  await client.invalidateQueries({ queryKey: [INBOX_ITEMS] });
  withdrawFailures(client);
}

/** Only the answer can have been lost. If the lists show that the change has worked, its message is wrong. */
function withdrawFailures(client: QueryClient): void {
  for (const progress of progresses.get(client)?.values() ?? []) {
    const { failed } = progress;
    if (!failed) continue;
    const item = findItem(client, failed.item.id);
    if (item && item.isDismissed !== failed.isDismissed) continue;
    progress.failed = undefined;
    say(progress, undefined);
  }
}

async function fade({ setLeaving }: Page, id: string): Promise<void> {
  setLeaving((ids) => new Set([...ids, id]));
  await new Promise((resolve) => setTimeout(resolve, FADE_MS));
  setLeaving((ids) => new Set([...ids].filter((each) => each !== id)));
}

/** An answer that is on its way does not know of the change, so it must not arrive after it. */
async function show(client: QueryClient, progress: Progress, change: Change): Promise<void> {
  if (progress.isShownDismissed === change.isDismissed) return;
  progress.isShownDismissed = change.isDismissed;
  await client.cancelQueries({ queryKey: [INBOX_ITEMS] });
  showDismissal(client, change);
}

/** An older message of the item would say the opposite. */
function say(progress: Progress, message: Progress["message"]): void {
  if (progress.message !== undefined) toast.dismiss(progress.message);
  progress.message = message;
}

/** With "Show dismissed" the row stays. */
const hasFade = () =>
  !parseFilters(window.location.search).dismissed &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Progress {
  /** The newest change decides, while it runs. */
  newest: Change | undefined;
  /** What the lists show, so that no count changes twice. */
  isShownDismissed: boolean;
  message: string | number | undefined;
  /** The change that `message` offers to repeat. */
  failed: Change | undefined;
}
const progresses = new WeakMap<QueryClient, Map<string, Progress>>();

function progressOf(client: QueryClient, { id, isDismissed }: InboxItemData): Progress {
  const all = progresses.get(client) ?? new Map<string, Progress>();
  progresses.set(client, all);
  const progress = all.get(id) ?? {
    ...{ newest: undefined, isShownDismissed: isDismissed, message: undefined, failed: undefined },
  };
  all.set(id, progress);
  return progress;
}

const isAnswer = (error: Error | undefined, code: ApiError["code"]) =>
  error instanceof ApiError && error.code === code;
