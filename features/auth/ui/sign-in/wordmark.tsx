import { useTranslations } from "next-intl";

/** The name of the product as its logo, for the pages without the app shell. */
export function Wordmark() {
  const t = useTranslations("app");

  return <p className="w-full max-w-120 text-lg font-semibold tracking-heading">{t("name")}</p>;
}
