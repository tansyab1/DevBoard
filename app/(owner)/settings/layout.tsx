import type { ReactNode } from "react";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { ClientMessages } from "@/i18n/client-messages";
import { SettingsNav } from "./settings-nav";

/** S5: the heading and the navigation around its four pages. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  await requireOwnerPage();

  return (
    <ClientMessages namespaces={["app", "common", "settings", "shell", "sync", "time"]}>
      <div className="grid gap-6">
        <h1>{CATALOGUE.settings.heading}</h1>
        {/* From 1024 px side by side, but not where large text leaves too little room for the menu. */}
        <div className="@container">
          <div className="grid items-start gap-6 lg:@xl:grid-cols-12">
            <SettingsNav className="lg:@xl:col-span-3" />
            <div className="grid min-w-0 gap-8 lg:@xl:col-span-9">{children}</div>
          </div>
        </div>
      </div>
    </ClientMessages>
  );
}
