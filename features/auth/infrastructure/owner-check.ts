import "server-only";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import type { OwnerCheck } from "../application/require-owner";
import { isSessionActive } from "./sessions";

/** The check of `web`, with its configuration and its database. */
export function webOwnerCheck(): OwnerCheck {
  const { appUrl, ownerGithubId } = getConfig("web");
  return {
    appUrl,
    isSessionActive: (token) => isSessionActive(getWebDatabase(), token, ownerGithubId),
  };
}
