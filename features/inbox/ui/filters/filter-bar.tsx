import { SlidersHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Ref, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DismissedFilter } from "../slots/dismiss";
import { AppFilter, type InboxApp } from "./app-filter";
import { countFilters, type InboxFilters } from "./filters";

export interface FilterControlsProps {
  filters: InboxFilters;
  apps: readonly InboxApp[] | undefined;
  onChoose: (change: Partial<InboxFilters>) => void;
}

export interface FilterBarProps extends FilterControlsProps {
  /** How many items the filters leave, as soon as it is known. */
  count: number | undefined;
  ref: Ref<HTMLDivElement>;
}

/** The filters in a row, and below 768 px in a sheet. The style sheet shows one of the two. */
export function FilterBar({ count, ref, ...controls }: FilterBarProps) {
  const t = useTranslations("inbox.filters");

  return (
    <div ref={ref}>
      <div
        role="group"
        aria-label={t("open")}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 max-md:hidden"
      >
        <FilterControls {...controls} />
      </div>
      <FilterSheet count={count} {...controls} />
    </div>
  );
}

function FilterControls({ filters, apps, onChoose }: FilterControlsProps) {
  const t = useTranslations("inbox.filters");
  const id = useId();
  const types = [
    ["all", t("all")],
    ["issue", t("issues")],
    ["pull_request", t("prs")],
  ] as const;

  return (
    <>
      <AppFilter apps={apps} app={filters.app} onChoose={(app) => onChoose({ app })} />
      <ToggleGroup
        type="single"
        aria-label={t("type")}
        value={filters.type ?? "all"}
        onValueChange={(value) => {
          const [type] = types.find(([each]) => each === value) ?? ["all"];
          onChoose({ type: type === "all" ? undefined : type });
        }}
      >
        {types.map(([value, label]) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="max-md:h-(--density-control-lg) max-md:px-4"
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex min-h-6 items-center gap-2 max-md:min-h-(--density-control-lg)">
        <Switch id={id} checked={filters.first} onCheckedChange={(first) => onChoose({ first })} />
        <Label htmlFor={id}>{t("firstTimeOnly")}</Label>
      </div>
      <DismissedFilter isOn={filters.dismissed} onChange={(dismissed) => onChoose({ dismissed })} />
    </>
  );
}

function FilterSheet({ count, ...controls }: FilterControlsProps & { count: number | undefined }) {
  const t = useTranslations("inbox.filters");
  const common = useTranslations("common");
  const [isOpen, setIsOpen] = useState(false);
  const applied = countFilters(controls.filters);

  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" className="h-(--density-control-lg) md:hidden">
          <SlidersHorizontalIcon aria-hidden="true" />
          {applied === 0 ? (
            t("open")
          ) : (
            <>
              <span className="sr-only">{t("openWithCount", { count: applied })}</span>
              {/* With a box of its own: Firefox sends no click for what lies in `display: contents`. */}
              <span aria-hidden="true" className="flex items-center gap-2">
                {t("open")}
                <Badge className="rounded-full tabular-nums">{applied}</Badge>
              </span>
            </>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" closeLabel={common("close")}>
        <SheetHeader>
          <SheetTitle>{t("open")}</SheetTitle>
        </SheetHeader>
        <SheetBody className="flex flex-col gap-4">
          <FilterControls {...controls} />
        </SheetBody>
        <SheetFooter>
          <SheetClose asChild>
            <Button className="h-(--density-control-lg)">
              {count === undefined ? common("close") : t("showResults", { count })}
            </Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
