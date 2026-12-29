import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { DensityPreference } from "@/features/settings/ui/preferences/density-preference";
import { ThemePreference } from "@/features/settings/ui/preferences/theme-preference";
import { CATALOGUE } from "@/i18n/catalogue";
import { readPreferences } from "@/lib/preferences";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: `${CATALOGUE.settings.appearance.heading} · ${CATALOGUE.settings.heading}` };
}

/** S5, Appearance: the choices of this browser (R-041, R-045). */
export default async function AppearancePage() {
  await requireOwnerPage();
  const cookieStore = await cookies();
  const { theme, density } = readPreferences((name) => cookieStore.get(name)?.value);
  const { heading, description } = CATALOGUE.settings.appearance;

  return (
    <Card>
      <CardHeader>
        <CardTitle headingLevel={2}>{heading}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8">
        <ThemePreference initial={theme} />
        <DensityPreference initial={density} />
      </CardContent>
    </Card>
  );
}
