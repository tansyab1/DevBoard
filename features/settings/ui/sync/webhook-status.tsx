import { useTranslations } from "next-intl";
import { ageText } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import type { Settings } from "./queries";

/** The date is visible text, not only a tooltip (RF-5). */
export function WebhookStatus({ isConfigured, lastDeliveryAt }: Settings["webhooks"]) {
  const t = useTranslations("settings.sync");
  const time = useTranslations("time");
  const now = useServerNow();

  if (isConfigured && lastDeliveryAt) {
    const at = new Date(lastDeliveryAt);
    return <p>{t("webhooksReceiving", { age: ageText(time, "ago", at, now), at })}</p>;
  }
  // R-045 also wants the link "Setup guide" after this text. There is no such guide yet.
  return <p>{isConfigured ? t("webhooksWaiting") : t("webhooksNotConfigured")}</p>;
}
