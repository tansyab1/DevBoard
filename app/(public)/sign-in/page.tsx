import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { noticeFor } from "@/features/auth/ui/sign-in/notice";
import { SignIn } from "@/features/auth/ui/sign-in/sign-in";
import { getConfig } from "@/platform/config";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("title") };
}

/**
 * S0, for everybody. It never sends anyone on because of a session cookie: the session may be over, and `/`
 * would send them back here for ever.
 */
export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const cookies = (await headers()).get("cookie");
  const notice = noticeFor(await searchParams, cookies, getConfig("web").appUrl);

  return <SignIn notice={notice} />;
}
