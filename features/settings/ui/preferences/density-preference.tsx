"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type Density, parsePreference } from "@/lib/preferences";
import { choosePreference } from "./browser-preferences";
import { usePreference } from "./use-preference";

const DENSITIES: readonly Density[] = ["compact", "comfortable"];

/** Settings › Appearance. Needs the namespace `settings`. */
export function DensityPreference({ initial }: { initial: Density }) {
  const t = useTranslations("settings.appearance");
  const choice = usePreference("density", initial);
  const id = useId();

  return (
    <div className="grid gap-3">
      <p id={id} className="font-medium">
        {t("density")}
      </p>
      <RadioGroup
        aria-labelledby={id}
        className="gap-1 max-md:gap-0"
        value={choice}
        onValueChange={(value) => {
          const density = parsePreference("density", value);
          if (density) choosePreference("density", density);
        }}
      >
        {DENSITIES.map((density) => (
          <div key={density} className="flex items-center">
            <RadioGroupItem id={`${id}-${density}`} value={density} />
            {/* The label is part of the target: 44 px high on a phone. */}
            <Label
              htmlFor={`${id}-${density}`}
              className="flex min-h-8 flex-1 items-center ps-2 max-md:min-h-11"
            >
              {t(density)}
            </Label>
          </div>
        ))}
      </RadioGroup>
    </div>
  );
}
