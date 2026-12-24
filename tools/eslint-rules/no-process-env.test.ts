import { noProcessEnv } from "./no-process-env.mjs";
import { ruleTester } from "./testing/rule-tester";

const errors = [{ messageId: "env" }];

ruleTester.run("no-process-env", noProcessEnv, {
  valid: [
    {
      name: "accepts the checked configuration",
      code: `import { config } from "@/platform/config";`,
    },
    {
      name: "accepts other parts of process",
      code: `process.on("SIGTERM", stop); process.exit(1);`,
    },
    { name: "accepts env of another object", code: "options.env;" },
    {
      name: "accepts a variable of the list",
      code: "process.env.NEXT_RUNTIME;",
      options: [{ allow: ["NEXT_RUNTIME"] }],
    },
  ],
  invalid: [
    { name: "reports process.env", code: "process.env.DATABASE_URL;", errors },
    { name: "reports process['env']", code: `process["env"];`, errors },
    { name: "reports globalThis.process.env", code: "globalThis.process.env.A;", errors },
    { name: "reports env taken out of process", code: "const { env } = process;", errors },
    {
      name: "reports an import of env",
      code: `import { env } from "node:process";`,
      errors,
    },
    {
      name: "reports another variable than the list has",
      code: "process.env.APP_URL;",
      options: [{ allow: ["NEXT_RUNTIME"] }],
      errors,
    },
  ],
});
