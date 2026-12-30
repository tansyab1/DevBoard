/**
 * What other features may use of `sync` (architecture §5). This file is closed: a task changes the
 * port file, and what that file exports is public. Rules of `domain` are not here, because `app/` and
 * `worker/` may import them and hand them to a use case.
 */
export * from "./ports/change-interval";
export * from "./ports/queue-app";
export * from "./ports/start-run";
