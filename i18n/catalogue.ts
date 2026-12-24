import "server-only";
import type { Messages } from "next-intl";
import messages from "@/messages/en.json";

/**
 * The whole catalogue with the literal type of each text, which TypeScript loses for a JSON file.
 * `messages.test.ts` proves that the type and the file agree. A client component must not import
 * the catalogue: it would send every text to the browser.
 */
export const CATALOGUE = messages as Messages;
