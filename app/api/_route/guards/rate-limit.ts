import "server-only";
import type { Guard } from "../guard";

/**
 * NO PROTECTION YET: this lets every request through and counts nothing.
 *
 * @stub T-015
 */
export const checkRateLimit: Guard = () => Promise.resolve();
