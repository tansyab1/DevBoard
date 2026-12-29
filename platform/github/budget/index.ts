import "server-only";
import { recordUsageEvent } from "@/features/usage/application";
import type { CreateBudget } from "../gateway";
import { createBudgetOn } from "./budget";
import { createStore } from "./store";

/**
 * DevBoard's share of GitHub's limits (ADR-0005): at most half of each, with a share that only the scheduled
 * sync can use, and silence for as long as GitHub asks for it. The counts are in `rate_limit_state`, so two
 * processes share them, and a restart forgets neither them nor a pause.
 *
 * `settle()` and `hitLimit()` never fail. `reserve()` and `admitToken()` fail if the database is out, because
 * nobody may then say that there is room or that there is no pause.
 */
export const createBudget: CreateBudget = (options) =>
  createBudgetOn({
    ...options,
    store: createStore(options.database),
    record: (event, generation) => recordUsageEvent(options.database, { generation, event }),
  });
