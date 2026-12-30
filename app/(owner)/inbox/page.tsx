import type { Metadata } from "next";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { parseFilters } from "@/features/inbox/ui/filters/filters";
import { CATALOGUE } from "@/i18n/catalogue";
import { ClientMessages } from "@/i18n/client-messages";
import { InboxScreen } from "./inbox-screen";
import { readInboxStart } from "./read-inbox-start";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: CATALOGUE.inbox.heading };
}

export interface InboxPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** S4: what waits for the owner in all visible apps, longest first. */
export default async function InboxPage({ searchParams }: InboxPageProps) {
  await requireOwnerPage();
  const filters = parseFilters(textOf(await searchParams));

  return (
    <ClientMessages namespaces={["common", "contributor", "inbox", "problem", "sync", "time"]}>
      <InboxScreen initial={readInboxStart(filters)} />
    </ClientMessages>
  );
}

/** The query part again as it was, so that the server and the browser read it in the same way. */
function textOf(params: Awaited<InboxPageProps["searchParams"]>): string {
  const pairs = Object.entries(params).flatMap(([name, value]) =>
    [value ?? []].flat().map((each) => [name, each]),
  );
  return new URLSearchParams(pairs).toString();
}
