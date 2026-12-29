import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { Connection } from "./_slots/connection";
import { DeleteAll } from "./_slots/delete-all";
import { SignOut } from "./_slots/sign-out";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: `${CATALOGUE.settings.account.heading} · ${CATALOGUE.settings.heading}` };
}

/** S5, Account: the connection, the sessions and the data. */
export default async function AccountPage() {
  await requireOwnerPage();
  const { heading, description } = CATALOGUE.settings.account;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle headingLevel={2}>{heading}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-8 empty:hidden">
          <Connection />
          <SignOut />
        </CardContent>
      </Card>
      <DeleteAll />
    </>
  );
}
