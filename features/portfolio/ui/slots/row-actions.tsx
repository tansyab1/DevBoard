"use client";

import { AppActionsMenu } from "@/components/devboard/app-actions-menu";
import type { ListFacts, OverviewApp } from "../overview-table/view";
import { focusHeading } from "../restored-app";
import { useHideApp } from "../use-hide-app";

export interface RowActionsProps {
  app: OverviewApp;
  facts: Pick<ListFacts, "refreshingApps" | "onRefresh">;
}

/** The menu with every link and action of an app, in the last cell of its row. */
export function RowActions({ app, facts: { refreshingApps, onRefresh } }: RowActionsProps) {
  const hide = useHideApp();
  return (
    <AppActionsMenu
      app={app}
      isSyncing={refreshingApps.has(app.id)}
      onRefresh={onRefresh && (() => onRefresh(app.id))}
      onHide={(trigger) => {
        // Before the row goes, or the focus would fall out of the list.
        focusNeighbour(trigger);
        hide(app);
      }}
    />
  );
}

/** The link of the next app, of the previous one after the last, or the heading if there is no other. */
function focusNeighbour(trigger: HTMLElement): void {
  const item = trigger.closest("[data-app]");
  const items = [...(item?.parentElement?.querySelectorAll(":scope > [data-app]") ?? [])];
  const place = items.findIndex((each) => each === item);
  const neighbour = items[place + 1] ?? items[place - 1];
  const link = neighbour?.querySelector<HTMLElement>("[data-slot=app-link]");
  if (link) link.focus();
  else focusHeading();
}
