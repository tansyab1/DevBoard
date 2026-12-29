"use client";

import { InboxIcon, LayoutGridIcon, LogOutIcon, SettingsIcon, SunMoonIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSignOut } from "@/features/auth/ui/sign-out";
import { CommandPalette } from "@/features/portfolio/ui/command-palette/command-palette";
import { choosePreference } from "@/features/settings/ui/preferences/browser-preferences";

const toggleTheme = () => {
  const isDark = document.documentElement.classList.contains("dark");
  choosePreference("theme", isDark ? "light" : "dark");
};

export interface CommandPaletteActionsProps {
  /** The heading of every section, by the last part of its address. */
  settingsSections: Readonly<Record<string, string>>;
}

/**
 * The entries of the command palette that belong to other features, which `features/portfolio` may not
 * import. T-101 adds "Refresh all" and the refresh of the open app here, and T-107 "Keyboard shortcuts".
 */
export function CommandPaletteActions({ settingsSections }: CommandPaletteActionsProps) {
  const t = useTranslations();
  const { signOut } = useSignOut();

  return (
    <CommandPalette
      pages={[
        { id: "overview", label: t("shell.overview"), Icon: LayoutGridIcon, href: "/" },
        { id: "inbox", label: t("shell.inbox"), Icon: InboxIcon, href: "/inbox" },
        ...Object.entries(settingsSections).map(([id, section]) => ({
          id: `settings/${id}`,
          label: t("palette.settingsSection", { section }),
          Icon: SettingsIcon,
          href: `/settings/${id}`,
        })),
      ]}
      actions={[
        { id: "theme", label: t("palette.toggleTheme"), Icon: SunMoonIcon, run: toggleTheme },
        {
          id: "sign-out",
          label: t("shell.signOut.label"),
          Icon: LogOutIcon,
          run: () => void signOut(),
        },
      ]}
    />
  );
}
