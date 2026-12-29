import type { CreateBudget } from "../gateway";

/** @stub T-045 grants every request and counts nothing. */
export const createBudget: CreateBudget = () => ({
  reserve: () => Promise.resolve({ isGranted: true, settle: () => Promise.resolve() }),
});
