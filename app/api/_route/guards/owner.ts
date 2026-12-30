import "server-only";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import type { Guard } from "../guard";

/** Refuses every request without a valid session of the owner (ADR-0003). */
export const checkOwner: Guard = ({ request }) =>
  requireOwner(request.headers.get("cookie"), webOwnerCheck());
