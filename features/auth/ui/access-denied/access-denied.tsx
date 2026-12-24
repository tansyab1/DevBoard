import { ShieldXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import type { RefusedAccount } from "../../domain/attempt";
import { FocusOnLoad } from "../sign-in/focus-on-load";
import { SignInButton } from "../sign-in/sign-in-button";
import { Wordmark } from "../sign-in/wordmark";

const HEADING_ID = "access-denied-heading";
const AVATAR_SIZE = 40;

/** The picture in twice its size on the screen (ux-spec.md §6). */
function sharpAvatar(address: string): string {
  const url = new URL(address);
  url.searchParams.set("s", String(2 * AVATAR_SIZE));
  return url.href;
}

/** S0b. Names the person who was refused, and says nothing about the owner (R-002). */
export function AccessDenied({ account }: { account?: RefusedAccount | undefined }) {
  const t = useTranslations("accessDenied");

  return (
    <main className="flex min-h-dvh flex-col items-center px-(--space-page-gutter) py-8 lg:py-10">
      <Wordmark />
      <div className="my-auto w-full max-w-120 py-10">
        <Card>
          <CardContent className="flex flex-col items-start gap-6">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted text-danger-foreground">
              <ShieldXIcon aria-hidden="true" className="size-8" />
            </div>
            <div className="flex w-full flex-col gap-4">
              {/* See S0 for the outline. */}
              <h1
                id={HEADING_ID}
                tabIndex={-1}
                className="text-balance wrap-anywhere outline-transparent"
              >
                {t("heading")}
              </h1>
              {account ? <RefusedPerson account={account} /> : <p>{t("bodyWithoutLogin")}</p>}
            </div>
            <SignInButton label={t("signInAgain")} />
          </CardContent>
        </Card>
      </div>
      <FocusOnLoad targetId={HEADING_ID} />
    </main>
  );
}

function RefusedPerson({ account: { login, avatarUrl } }: { account: RefusedAccount }) {
  const t = useTranslations("accessDenied");
  const name = (text: ReactNode) => <strong className="font-semibold">{text}</strong>;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Avatar size={AVATAR_SIZE}>
        <AvatarImage src={avatarUrl && sharpAvatar(avatarUrl)} />
        <AvatarFallback name={login} />
      </Avatar>
      <p className="min-w-0 flex-1 basis-40 wrap-anywhere">{t.rich("body", { login, name })}</p>
    </div>
  );
}
