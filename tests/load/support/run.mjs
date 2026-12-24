import { register } from "tsx/esm/api";

/* `pnpm test:load`. Node itself cannot read the TypeScript of the test stack. */
register();
await import("./run.ts");
