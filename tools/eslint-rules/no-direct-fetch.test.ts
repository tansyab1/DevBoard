import { noDirectFetch } from "./no-direct-fetch.mjs";
import { ruleTester } from "./testing/rule-tester";

const errors = [{ messageId: "fetch" }];

ruleTester.run("no-direct-fetch", noDirectFetch, {
  valid: [
    { name: "accepts a wrapper", code: "outboundFetch(url); gateway.fetch(url);" },
    {
      name: "accepts a parameter called fetch",
      code: "function read(fetch) { return fetch(url); }",
    },
    { name: "accepts the type of fetch", code: "type Fetch = typeof fetch;" },
  ],
  invalid: [
    { name: "reports fetch", code: "fetch(url);", errors },
    { name: "reports globalThis.fetch", code: "globalThis.fetch(url);", errors },
    { name: "reports window.fetch", code: `window["fetch"](url);`, errors },
    { name: "reports fetch under another name", code: "const load = fetch;", errors },
  ],
});
