"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { leaveOwnerPages } from "@/lib/leave-owner-pages";
import { ApiError, callApi } from "@/platform/http/client";

const SIGN_IN = "/sign-in";

/** What to say. Without an answer the session may have ended or not, so the text claims neither. */
function failureOf(error: unknown): "failed" | "rateLimited" | "unconfirmed" {
  if (!(error instanceof ApiError)) return "unconfirmed";
  return error.code === "rate_limited" ? "rateLimited" : "failed";
}

/**
 * Signs the owner out and goes to S0 (R-038). Toasts show that it runs, or that it failed, with "Retry". Needs
 * the messages `shell` and `common`.
 */
export function useSignOut(): { signOut: () => Promise<void>; isPending: boolean } {
  const t = useTranslations("shell.signOut");
  const tCommon = useTranslations("common");
  const [isPending, setIsPending] = useState(false);
  // The state is only there after the next render, which is too late for a second press.
  const isRunning = useRef(false);

  const signOut = async () => {
    if (isRunning.current) return;
    isRunning.current = true;
    setIsPending(true);
    // A new toast for each try: the one of the try before is still closing.
    const id = toast.loading(t("pending"));
    try {
      await callApi("delete", "/api/v1/session");
    } catch (error) {
      const hasEnded = error instanceof ApiError && error.code === "unauthenticated";
      if (!hasEnded) {
        isRunning.current = false;
        setIsPending(false);
        const action = { label: tCommon("retry"), onClick: () => void signOut() };
        toast.error(t(failureOf(error)), { id, action });
        return;
      }
    }
    leaveOwnerPages(SIGN_IN);
  };

  return { signOut, isPending };
}
