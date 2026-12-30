import { noForeignConfig } from "./no-foreign-config.mjs";
import { ruleTester } from "./testing/rule-tester";

const WEB = [{ processes: ["web"] }];
const FROM_CALLER = [{ processes: ["web"], fromCaller: true }];
const IMPORT = `import { getConfig } from "@/platform/config";`;
const errors = [{ messageId: "foreign" }];

ruleTester.run("no-foreign-config", noForeignConfig, {
  valid: [
    {
      name: "accepts the configuration of its own process",
      code: `${IMPORT} getConfig("web").appUrl;`,
      options: WEB,
    },
    {
      name: "accepts a function of the same name from this file",
      code: `const getConfig = (name) => name; getConfig("worker");`,
      options: WEB,
    },
    {
      name: "accepts the type of the function",
      code: `${IMPORT} type Read = typeof getConfig;`,
      options: WEB,
    },
    {
      name: "accepts other exports of platform/config",
      code: `import { ConfigError } from "@/platform/config"; throw new ConfigError("worker", []);`,
      options: WEB,
    },
    {
      name: "accepts a name from the caller where that is allowed",
      code: `${IMPORT} export const level = (name) => getConfig(name).logLevel;`,
      options: FROM_CALLER,
    },
  ],
  invalid: [
    {
      name: "reports the configuration of the worker",
      code: `${IMPORT} getConfig("worker");`,
      options: WEB,
      errors,
    },
    {
      name: "reports the configuration of the setup commands",
      code: `${IMPORT} getConfig("github-setup");`,
      options: WEB,
      errors,
    },
    {
      name: "reports readConfig",
      code: `import { readConfig } from "../config"; readConfig("worker", env);`,
      options: WEB,
      errors,
    },
    {
      name: "reports a renamed import",
      code: `import { getConfig as read } from "@/platform/config"; read("worker");`,
      options: WEB,
      errors,
    },
    {
      name: "reports a namespace import",
      code: `import * as config from "@/platform/config"; config.getConfig("worker");`,
      options: WEB,
      errors,
    },
    {
      name: "reports a dynamic import",
      code: `const { getConfig: read } = await import("@/platform/config"); read("worker");`,
      options: WEB,
      errors,
    },
    {
      name: "reports a name that is not written out",
      code: `${IMPORT} export const load = (name) => getConfig(name);`,
      options: WEB,
      errors,
    },
    {
      name: "reports the function handed on",
      code: `${IMPORT} export const all = ["worker"].map(getConfig);`,
      options: FROM_CALLER,
      errors,
    },
    {
      name: "reports a re-export",
      code: `export { getConfig } from "@/platform/config";`,
      options: WEB,
      errors,
    },
    {
      name: "reports a foreign name also where the caller may give one",
      code: `${IMPORT} getConfig("worker");`,
      options: FROM_CALLER,
      errors,
    },
  ],
});
