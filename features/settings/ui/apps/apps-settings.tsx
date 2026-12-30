import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type HiddenApp, HiddenApps, type HiddenAppsProps } from "./hidden-apps";
import { type VisibleApp, VisibleApps, type VisibleAppsProps } from "./visible-apps";

export interface AppsSettingsProps<Visible extends VisibleApp, Hidden extends HiddenApp> {
  readonly visible: VisibleAppsProps<Visible>;
  readonly hidden: HiddenAppsProps<Hidden>;
}

/** S5, Apps: the visible apps, and those that are hidden or purged. */
export function AppsSettings<Visible extends VisibleApp, Hidden extends HiddenApp>({
  visible,
  hidden,
}: AppsSettingsProps<Visible, Hidden>) {
  const t = useTranslations("settings.apps");

  return (
    <Card>
      <CardHeader>
        <CardTitle headingLevel={2}>{t("heading")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-8">
        <VisibleApps {...visible} />
        <HiddenApps {...hidden} />
      </CardContent>
    </Card>
  );
}
