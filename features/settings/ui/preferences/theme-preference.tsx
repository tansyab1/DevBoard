"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { parsePreference, type Theme } from "@/lib/preferences";
import { choosePreference } from "./browser-preferences";
import { THEMES } from "./theme-names";
import { usePreference } from "./use-preference";

/** Settings › Appearance. Needs the namespaces `settings` and `shell`. */
export function ThemePreference({ initial }: { initial: Theme }) {
  const t = useTranslations();
  const choice = usePreference("theme", initial);
  const labelId = useId();

  return (
    <div className="grid gap-3">
      <p id={labelId} className="font-medium">
        {t("settings.appearance.theme")}
      </p>
      <RadioGroup
        aria-labelledby={labelId}
        className="md:grid-cols-3"
        value={choice}
        onValueChange={(value) => {
          const theme = parsePreference("theme", value);
          if (theme) choosePreference("theme", theme);
        }}
      >
        {THEMES.map(({ theme, Icon }) => (
          <RadioGroupItem
            key={theme}
            variant="tile"
            value={theme}
            // The colour is not on the icon, because forced colours leave an SVG as it is.
            preview={
              <span className="text-muted-foreground">
                <Icon className="size-5" />
              </span>
            }
          >
            {t(`shell.theme.${theme}`)}
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </div>
  );
}
