import "server-only";
import { ProblemError } from "@/platform/http/problem";
import type { Guard } from "../guard";

/**
 * Not finished: refuses every request that needs the owner, because there are no sessions yet.
 *
 * @stub T-028
 */
export const checkOwner: Guard = () => Promise.reject(new ProblemError("unauthenticated"));
