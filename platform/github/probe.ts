import type { CreatePauseRecorder, CreateProbe } from "./gateway";

/** @stub T-153 knows no app, sends nothing and says that GitHub answered. */
export const createProbe: CreateProbe = () => ({
  apps: () => Promise.resolve([]),
  ask: () => Promise.resolve(true),
  askRateLimit: () => Promise.resolve(true),
});

/** @stub T-153 stores nothing. */
export const createPauseRecorder: CreatePauseRecorder = () => ({
  started: () => Promise.resolve(),
  becamePartial: () => Promise.resolve(),
  ended: () => Promise.resolve(),
});
