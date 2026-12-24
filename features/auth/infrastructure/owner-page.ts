import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ProblemError } from "@/platform/http/problem";
import { requireOwner } from "../application/require-owner";
import { webOwnerCheck } from "./owner-check";

const SIGN_IN = "/sign-in";

/**
 * `requireOwner()` for pages: without a session the page goes to S0. Every page and layout for the owner
 * starts with `await requireOwnerPage()`, and so does its `generateMetadata()`. A layout alone protects
 * nothing, because Next.js does not run it again when only the page changes.
 */
export async function requireOwnerPage(): Promise<void> {
  const cookieHeader = (await headers()).get("cookie");
  try {
    await requireOwner(cookieHeader, webOwnerCheck());
  } catch (error) {
    if (error instanceof ProblemError && error.code === "unauthenticated") redirect(SIGN_IN);
    throw error;
  }
}
