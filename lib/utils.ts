import { createCn } from "cn/engine";
import tables from "./cn-tables.gen";

/**
 * Joins class names; of two classes that set the same property, the last one wins.
 * Components import it from here and not from "cn", which does not know the token names of
 * `cn.config.mjs`: it takes `text-display` for a colour and drops it beside `text-foreground`.
 *
 * The tables are built before (`pnpm cn:build`). `cn/config` would build them in every browser.
 */
export const cn = createCn(tables);
