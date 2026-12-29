import { LayoutGridIcon, Table2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { OverviewView } from "../overview-table/view";
import { useRemembered } from "./use-remembered";

type Layout = OverviewView["layout"];

/**
 * How the list looks. It is not in the address, because it belongs to the browser and not to the link.
 *
 * Limit: the server does not know the choice and sends the default. An owner who has chosen another look
 * sees the list change once, right after the page has loaded.
 */
export function useListLook() {
  const [layout, setLayout] = useRemembered<Layout>(
    "devboard_overview_layout",
    ["table", "cards"],
    "table",
  );
  const [descriptions, setDescriptions] = useRemembered(
    "devboard_overview_descriptions",
    ["short", "full"],
    "short",
  );
  return {
    layout,
    setLayout,
    areDescriptionsFull: descriptions === "full",
    setAreDescriptionsFull: (areFull: boolean) => setDescriptions(areFull ? "full" : "short"),
  };
}

export function ListLook({
  layout,
  setLayout,
  areDescriptionsFull,
  setAreDescriptionsFull,
}: ReturnType<typeof useListLook>) {
  const t = useTranslations("overview.toolbar");
  const id = useId();

  return (
    <>
      <div className="flex items-center gap-2">
        <Switch id={id} checked={areDescriptionsFull} onCheckedChange={setAreDescriptionsFull} />
        <Label htmlFor={id}>{t("fullDescriptions")}</Label>
      </div>
      <ToggleGroup
        type="single"
        aria-label={t("view")}
        value={layout}
        // The group has no other values.
        onValueChange={(value) => setLayout(value as Layout)}
        className="max-md:hidden"
      >
        <ToggleGroupItem value="table">
          <Table2Icon aria-hidden="true" />
          {t("table")}
        </ToggleGroupItem>
        <ToggleGroupItem value="cards">
          <LayoutGridIcon aria-hidden="true" />
          {t("cards")}
        </ToggleGroupItem>
      </ToggleGroup>
    </>
  );
}
