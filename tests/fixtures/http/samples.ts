import type { components } from "@/platform/http/api-types.gen";

/** Sample answers and requests. The contract helper accepts every one of them. */

export const REQUEST_ID = "0198f3a1-7c1e-7c52-9d0a-1f2e3d4c5b6a";
export const SERVER_TIME = new Date("2026-03-01T10:00:00.000Z");

export const excludedRepositories: components["schemas"]["ExcludedRepository"][] = [
  { githubRepoId: "900000001" },
  { githubRepoId: "900000002" },
];

export const deletionResult: components["schemas"]["DeletionResult"] = { status: "completed" };

export const usageEvent: components["schemas"]["UsageEvent"] = {
  event: "overview_viewed",
  fields: { appCount: 50, renderMs: 120 },
};

type ProblemCode = components["schemas"]["Problem"]["code"];

/** For each code, its status and an operation of the contract that declares this status. */
export const problemSamples: Record<ProblemCode, { status: number; method: string; path: string }> =
  {
    malformed_json: { status: 400, method: "POST", path: "/api/v1/imports" },
    unauthenticated: { status: 401, method: "GET", path: "/api/v1/apps" },
    invalid_signature: { status: 401, method: "POST", path: "/api/webhooks/github" },
    csrf_rejected: { status: 403, method: "POST", path: "/api/v1/imports" },
    not_found: { status: 404, method: "PATCH", path: "/api/v1/apps/{appId}" },
    app_visible: { status: 409, method: "POST", path: "/api/v1/apps/{appId}/purge" },
    no_visible_apps: { status: 409, method: "POST", path: "/api/v1/sync-runs" },
    not_connected: { status: 409, method: "POST", path: "/api/v1/imports" },
    payload_too_large: { status: 413, method: "POST", path: "/api/v1/imports" },
    unsupported_media_type: { status: 415, method: "POST", path: "/api/v1/imports" },
    wrong_host: { status: 421, method: "GET", path: "/api/v1/apps" },
    validation_failed: { status: 422, method: "POST", path: "/api/v1/imports" },
    confirmation_mismatch: { status: 422, method: "POST", path: "/api/v1/instance/deletion" },
    deletion_id_expired: { status: 422, method: "POST", path: "/api/v1/instance/deletion" },
    rate_limited: { status: 429, method: "GET", path: "/api/v1/apps" },
    internal_error: { status: 500, method: "GET", path: "/api/v1/apps" },
    rolled_back: { status: 503, method: "POST", path: "/api/v1/instance/deletion" },
    result_unknown: { status: 503, method: "POST", path: "/api/v1/instance/deletion" },
    unavailable: { status: 503, method: "POST", path: "/api/v1/instance/deletion" },
  };
