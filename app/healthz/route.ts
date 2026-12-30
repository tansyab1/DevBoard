import { defineRoute } from "@/app/api/_route/define-route";

/** Liveness: the process answers. It asks nothing else, so an outage of the database restarts no `web`. */
export const GET = defineRoute({
  route: "/healthz",
  access: "public",
  successLogLevel: "debug",
  handler: () => Response.json({ status: "ok" }),
});
