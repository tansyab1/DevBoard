"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { leaveOwnerPages } from "@/lib/leave-owner-pages";
import { ApiError } from "@/platform/http/client";

const MAX_RETRIES = 2;
const SERVER_ERROR = 500;
const SIGN_IN = "/sign-in";

/** The same question gets the same refusal, and after 429 it would only use up the limit. */
const isRefusal = (error: Error) => error instanceof ApiError && error.status < SERVER_ERROR;

/**
 * Without a session, no answer of the owner's pages will come any more. A query that expects this end
 * itself, such as one after "Delete all data", catches the error in its `queryFn`.
 */
function createLeave(): (error: Error) => void {
  let hasLeft = false;
  return (error) => {
    if (hasLeft || !(error instanceof ApiError) || error.code !== "unauthenticated") return;
    // Several requests can hear it before the browser has left.
    hasLeft = true;
    leaveOwnerPages(SIGN_IN);
  };
}

function createQueryClient(): QueryClient {
  const onError = createLeave();
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { retry: (failures, error) => failures < MAX_RETRIES && !isRefusal(error) },
    },
  });
}

export type OwnerProvidersProps = {
  /** The database time of this answer. */
  serverTime: string;
  children: ReactNode;
};

/** What client components of every owner page share. A tooltip needs nothing from here. */
export function OwnerProviders({ serverTime, children }: OwnerProvidersProps) {
  const t = useTranslations("common");
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <ServerClockProvider serverTime={serverTime}>
        {children}
        <Toaster label={t("notifications")} closeLabel={t("close")} />
      </ServerClockProvider>
    </QueryClientProvider>
  );
}
