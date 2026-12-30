import { useTranslations } from "next-intl";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

export interface DismissedFilterProps {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}

/** The switch "Show dismissed": the way back that has no time limit (R-029). */
export function DismissedFilter({ isOn, onChange }: DismissedFilterProps) {
  const t = useTranslations("inbox.filters");
  const id = useId();

  return (
    <div className="flex min-h-6 items-center gap-2 max-md:min-h-(--density-control-lg)">
      <Switch id={id} checked={isOn} onCheckedChange={onChange} />
      <Label htmlFor={id}>{t("showDismissed")}</Label>
    </div>
  );
}
