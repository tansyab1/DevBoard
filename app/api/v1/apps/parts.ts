import "server-only";
import { createTranslator } from "next-intl";
import type { ListAppsParts } from "@/features/portfolio/application/list";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { syncErrorState } from "@/features/sync/domain/error-state";
import { CATALOGUE } from "@/i18n/catalogue";
import { LOCALE } from "@/i18n/config";
import { ageText } from "@/lib/datetime/age";
import { getWebDatabase } from "@/platform/db";

const texts = { locale: LOCALE, messages: CATALOGUE } as const;
const linkText = createTranslator({ ...texts, namespace: "appActions.link" });
const reasonText = createTranslator({ ...texts, namespace: "attention.reason" });
const timeText = createTranslator({ ...texts, namespace: "time" });

const describeWait: ListAppsParts["describeWait"] = ({ kind, number, since }, now) =>
  reasonText(kind, {
    number: String(number),
    duration: ageText(timeText, "long", since, now.getTime()),
  });

/** What `listApps()` needs from other features and from the texts, for the API and for the page. */
export const listParts: ListAppsParts = {
  readOverview: (visibility) => readOverview(getWebDatabase(), visibility),
  syncErrorState,
  describeWait,
  linkLabels: { github: linkText("github"), homepage: linkText("homepage") },
};
