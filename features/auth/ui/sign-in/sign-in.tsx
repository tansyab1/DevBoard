import { useTranslations } from "next-intl";
import { FocusOnLoad } from "./focus-on-load";
import type { Notice } from "./notice";
import { ProductPreview } from "./product-preview";
import { SignInButton } from "./sign-in-button";
import { SignInNotice } from "./sign-in-notice";
import { Wordmark } from "./wordmark";

const HEADING_ID = "sign-in-heading";
const NOTICE_ID = "sign-in-notice";

/** S0. The way into DevBoard, with one message about what ended before. */
export function SignIn({ notice }: { notice?: Notice | undefined }) {
  const t = useTranslations("signIn");

  return (
    <main className="grid min-h-dvh lg:grid-cols-12">
      <div className="flex min-w-0 flex-col items-center px-(--space-page-gutter) py-8 lg:col-span-5 lg:py-10">
        <Wordmark />
        <div className="my-auto flex w-full max-w-120 flex-col gap-6 py-10">
          <div className="flex flex-col gap-4">
            {/* It gets the focus on load, but nobody can use it, so only forced colours draw the outline. */}
            <h1
              id={HEADING_ID}
              tabIndex={-1}
              className="text-display text-balance wrap-anywhere outline-transparent"
            >
              {t("heading")}
            </h1>
            <p className="text-base text-muted-foreground">{t("description")}</p>
          </div>
          {notice && <SignInNotice id={NOTICE_ID} notice={notice} />}
          <div className="flex flex-col gap-3">
            <SignInButton label={t("submit")} />
            <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
          </div>
        </div>
      </div>
      <ProductPreview className="hidden min-w-0 overflow-hidden lg:col-span-7 lg:flex" />
      <FocusOnLoad targetId={notice ? NOTICE_ID : HEADING_ID} />
    </main>
  );
}
