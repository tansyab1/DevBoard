import { getRequestConfig } from "next-intl/server";
import { CATALOGUE } from "./catalogue";
import { FORMATS, LOCALE, SERVER_TIME_ZONE } from "./config";

/** Messages of server components. They stay on the server; see `ClientMessages` for the browser. */
export default getRequestConfig(() =>
  Promise.resolve({
    locale: LOCALE,
    messages: CATALOGUE,
    formats: FORMATS,
    timeZone: SERVER_TIME_ZONE,
  }),
);
