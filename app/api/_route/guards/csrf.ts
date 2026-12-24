import "server-only";
import { ProblemError } from "@/platform/http/problem";
import type { Guard } from "../guard";

/**
 * Not finished: refuses every request that needs a CSRF check, also a correct one.
 *
 * @stub T-028
 */
export const checkCsrf: Guard = () => Promise.reject(new ProblemError("csrf_rejected"));
