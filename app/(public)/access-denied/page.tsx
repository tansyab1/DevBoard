import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { readRefusedAccount } from "@/features/auth/domain/attempt";
import { AccessDenied } from "@/features/auth/ui/access-denied/access-denied";
import { getConfig } from "@/platform/config";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("accessDenied");
  return { title: t("title") };
}

/** S0b, for everybody. The name comes from the cookie of the refusal, which lives 60 seconds. */
export default async function AccessDeniedPage() {
  const cookies = (await headers()).get("cookie");

  return <AccessDenied account={readRefusedAccount(cookies, getConfig("web").appUrl)} />;
}
