/**
 * What other features may use of `trends` (architecture §5). This file is closed: a task changes the
 * port file, and what that file exports is public. Rules of `domain` are not here, because `app/` and
 * `worker/` may import them and hand them to a use case.
 */
export * from "./ports/queue-backfill";
export * from "./ports/snapshot";
