import { CATALOGUE } from "@/i18n/catalogue";
import { ClientMessages } from "@/i18n/client-messages";
import { CommandPaletteActions } from "./command-palette-actions";

const { sync, apps, appearance, account } = CATALOGUE.settings;

/** Top bar: the search button, and the command palette (S7) that it opens. */
export const CommandPalette = () => (
  <ClientMessages namespaces={["appActions", "common", "palette", "shell"]}>
    <CommandPaletteActions
      settingsSections={{
        sync: sync.heading,
        apps: apps.heading,
        appearance: appearance.heading,
        account: account.heading,
      }}
    />
  </ClientMessages>
);
