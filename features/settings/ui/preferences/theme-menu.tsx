"use client";

import { MoonIcon, SunIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { parsePreference } from "@/lib/preferences";
import { choosePreference } from "./browser-preferences";
import { THEMES } from "./theme-names";
import { usePreference } from "./use-preference";

/** For the top bar from 768 px. Below that the theme is in Settings (ux-spec.md §2). */
export function ThemeMenu() {
  const t = useTranslations("shell");
  const name = t("changeTheme");

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={name}>
              {/* CSS chooses, because the server does not know the theme of the screen. */}
              <SunIcon className="dark:hidden" />
              <MoonIcon className="hidden dark:block" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <Themes />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A component of its own, because it is there only while the menu is open: long after hydration. */
function Themes() {
  const t = useTranslations("shell.theme");
  const choice = usePreference("theme", "system");

  return (
    <DropdownMenuRadioGroup
      // There is no label inside. The button already names the menu.
      aria-labelledby={undefined}
      value={choice}
      onValueChange={(value) => {
        const theme = parsePreference("theme", value);
        if (theme) choosePreference("theme", theme);
      }}
    >
      {THEMES.map(({ theme, Icon }) => (
        <DropdownMenuRadioItem key={theme} value={theme}>
          <Icon aria-hidden="true" className="size-4" />
          {t(theme)}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
