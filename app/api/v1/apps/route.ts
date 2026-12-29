import { createTranslator } from "next-intl";
import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { cursorText, listApps, type ListAppsParts } from "@/features/portfolio/application/list";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { syncErrorState } from "@/features/sync/domain/error-state";
import { CATALOGUE } from "@/i18n/catalogue";
import { LOCALE } from "@/i18n/config";
import { ageText } from "@/lib/datetime/age";
import { getWebDatabase } from "@/platform/db";
import { success } from "@/platform/http/respond";
import { integerText } from "@/platform/http/validate";

/** Architecture §7: the usual 200 apps fit in one page. */
const MOST_APPS = 200;

const texts = { locale: LOCALE, messages: CATALOGUE } as const;
const linkText = createTranslator({ ...texts, namespace: "appActions.link" });
const reasonText = createTranslator({ ...texts, namespace: "attention.reason" });
const timeText = createTranslator({ ...texts, namespace: "time" });

const describeWait: ListAppsParts["describeWait"] = ({ kind, number, since }, now) =>
  reasonText(kind, {
    number: String(number),
    duration: ageText(timeText, "long", since, now.getTime()),
  });

/** The overview (R-010). The browser sorts, filters and searches what it has loaded. */
export const GET = defineRoute({
  route: "/api/v1/apps",
  query: z.strictObject({
    visibility: z.enum(["visible", "hidden"]).default("visible"),
    limit: integerText({ min: 1, max: MOST_APPS }).default(MOST_APPS),
    cursor: cursorText.optional(),
  }),
  handler: async ({ query }) => {
    const { apps, meta } = await listApps(query, {
      readOverview: (visibility) => readOverview(getWebDatabase(), visibility),
      syncErrorState,
      describeWait,
      linkLabels: { github: linkText("github"), homepage: linkText("homepage") },
    });
    return success(apps, meta);
  },
});
