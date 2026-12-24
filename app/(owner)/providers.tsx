"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { ApiError } from "@/platform/http/client";

const MAX_RETRIES = 2;
const SERVER_ERROR = 500;

/** The same question gets the same refusal, and after 429 it would only use up the limit. */
const isRefusal = (error: Error) => error instanceof ApiError && error.status < SERVER_ERROR;

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: (failures, error) => failures < MAX_RETRIES && !isRefusal(error) },
    },
  });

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
