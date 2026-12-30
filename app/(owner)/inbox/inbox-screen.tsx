"use client";

import { Inbox, type InboxProps } from "@/features/inbox/ui/list/inbox";
import type { ListParts } from "@/features/inbox/ui/list/items";
import { loadRowWindow } from "@/features/portfolio/ui/overview-table/load-row-window";
import { useScrollAnchor } from "@/features/portfolio/ui/overview-table/use-scroll-anchor";
import { useFreshness } from "@/features/sync/ui/use-freshness";

const ScrollAnchor: ListParts["ScrollAnchor"] = ({ listRef, isOn }) => {
  useScrollAnchor(listRef, isOn);
  return null;
};

/** Gives the inbox what other features know: how old the data is, and how a long list works. */
export function InboxScreen({ initial }: Pick<InboxProps, "initial">) {
  return (
    <Inbox
      initial={initial}
      freshness={useFreshness()}
      loadRowWindow={loadRowWindow}
      ScrollAnchor={ScrollAnchor}
    />
  );
}
