import type { paths } from "@/platform/http/api-types.gen";
import type { Logger } from "@/platform/logging";

/** A path of the contract, such as `/api/v1/apps/{appId}`. It holds no ID, so it may be logged. */
export type RouteTemplate = keyof paths;

export interface GuardInput {
  readonly request: Request;
  readonly route: RouteTemplate;
  readonly requestId: string;
  readonly log: Logger;
}

/** Lets a request through by returning, and refuses it by throwing a `ProblemError`. */
export type Guard = (input: GuardInput) => Promise<void>;
