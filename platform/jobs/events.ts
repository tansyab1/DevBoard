import type { PgBoss } from "pg-boss";
import type { Logger } from "@/platform/logging";

/** The events hold original error texts and SQL, so only codes leave here (ADR-0004). */
export function logEvents(boss: Pick<PgBoss, "on">, log: Logger): void {
  boss.on("error", (error) => {
    // The adapter has logged these already, with more detail.
    if (error.name !== "JobDatabaseError") log.error("pg-boss reported an error", {}, error);
  });
  boss.on("warning", ({ data }) => {
    const { type, queue } = data as { type?: unknown; queue?: unknown };
    log.warn("pg-boss reported a warning", {
      type: typeof type === "string" ? type : undefined,
      queue: typeof queue === "string" ? queue : undefined,
    });
  });
}
