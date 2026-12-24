import { noPackageCn } from "./no-package-cn.mjs";
import { ruleTester } from "./testing/rule-tester";

const errors = [{ message: /import \{ cn \} from "@\/lib\/utils"/ }];

ruleTester.run("no-package-cn", noPackageCn, {
  valid: [
    { name: "accepts cn of lib/utils", code: `import { cn } from "@/lib/utils";` },
    { name: "accepts a package whose name only starts alike", code: `import x from "cnx";` },
    { name: "accepts an own file named cn", code: `import x from "./cn";` },
  ],
  invalid: [
    { name: "reports what shadcn add writes", code: `import { cn } from "cn";`, errors },
    { name: "reports a path of the package", code: `import { cn } from "cn/lite";`, errors },
    { name: "reports a re-export", code: `export { cn } from "cn";`, errors },
    { name: "reports a full re-export", code: `export * from "cn";`, errors },
    { name: "reports a dynamic import", code: `await import("cn");`, errors },
    { name: "reports require", code: `require("cn");`, errors },
  ],
});
