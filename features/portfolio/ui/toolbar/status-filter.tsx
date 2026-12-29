import {
  ArchiveIcon,
  HammerIcon,
  LightbulbIcon,
  type LucideIcon,
  RocketIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { STATUSES, type UrlState } from "../../domain/url-state";
import type { OverviewApp } from "../overview-table/view";
import { ChoiceSelect } from "./choice-select";

type Status = UrlState["status"];

/** Those of `StatusBadge`. A test compares them. */
const ICONS: Partial<Record<Status, LucideIcon>> = {
  idea: LightbulbIcon,
  building: HammerIcon,
  released: RocketIcon,
  maintained: ShieldCheckIcon,
  archived: ArchiveIcon,
};

export interface StatusFilterProps {
  /**
   * Every visible app, for the counts: how many apps have a status, whatever the text of the search is. The
   * UX spec only asks for "a count". Nothing while the apps load.
   */
  apps: readonly OverviewApp[] | undefined;
  status: Status;
  onChoose: (status: Status) => void;
}

/** A row of buttons, and a menu where the row has no room. The style sheet shows one of the two. */
export function StatusFilter({ apps, status, onChoose }: StatusFilterProps) {
  const t = useTranslations();
  const name = t("overview.toolbar.status");
  const choices = (["all", ...STATUSES] as const).map((value) => {
    const label = value === "all" ? t("overview.toolbar.allStatuses") : t(`status.${value}`);
    const count = apps?.filter((app) => value === "all" || app.status === value).length;
    return {
      value,
      label: count === undefined ? label : t("common.labelWithCount", { label, count }),
    };
  });

  return (
    <>
      <ToggleGroup
        type="single"
        aria-label={name}
        value={status}
        // The group has no other values.
        onValueChange={(value) => onChoose(value as Status)}
        className="max-md:hidden"
      >
        {choices.map(({ value, label }) => {
          const Icon = ICONS[value];
          return (
            // Narrow enough for one line at 768 px, also with 200 apps.
            <ToggleGroupItem
              key={value}
              value={value}
              className="gap-1 px-1.5 tabular-nums max-lg:text-xs"
            >
              {Icon && <Icon aria-hidden="true" />}
              {label}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      <ChoiceSelect
        label={name}
        value={status}
        choices={choices}
        onChoose={onChoose}
        className="md:hidden"
      />
    </>
  );
}
