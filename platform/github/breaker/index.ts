import type { CreateBreaker } from "../gateway";

/** @stub T-044 is always closed, and says that every failure is one of the app alone. */
export const createBreaker: CreateBreaker = () => ({
  admit: () => true,
  test: () => Promise.resolve("closed"),
});
