import { allowedPackages } from "./allowed-packages.mjs";
import { noDirectFetch } from "./no-direct-fetch.mjs";
import { noForeignConfig } from "./no-foreign-config.mjs";
import { noLiteralText } from "./no-literal-text.mjs";
import { noPackageCn } from "./no-package-cn.mjs";
import { noProcessEnv } from "./no-process-env.mjs";
import { noRawSql } from "./no-raw-sql.mjs";
import { noRawVisualValues } from "./no-raw-visual-values.mjs";

/** Rules of this project. `eslint.config.mjs` says where each one applies. */
export const devboard = {
  rules: {
    "allowed-packages": allowedPackages,
    "no-direct-fetch": noDirectFetch,
    "no-foreign-config": noForeignConfig,
    "no-literal-text": noLiteralText,
    "no-package-cn": noPackageCn,
    "no-process-env": noProcessEnv,
    "no-raw-sql": noRawSql,
    "no-raw-visual-values": noRawVisualValues,
  },
};
