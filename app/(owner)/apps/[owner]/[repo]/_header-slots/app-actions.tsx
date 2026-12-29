"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { AppActionsMenu } from "@/components/devboard/app-actions-menu";
import type { OverviewApp } from "@/features/portfolio/ui/overview-table/view";
import { focusHeading } from "@/features/portfolio/ui/restored-app";
import { useHideApp } from "@/features/portfolio/ui/use-hide-app";

/** The menu of the app in the header of S3. After a hide the owner is on the heading of S2 (R-007). */
export function AppActions({ app }: { app: OverviewApp }) {
  const hide = useHideApp();
  const router = useRouter();
  const isHidden = useRef(false);

  useEffect(
    () => () => {
      // The overview has just taken the place of this page.
      if (isHidden.current) focusHeading();
    },
    [],
  );

  return (
    <AppActionsMenu
      context="header"
      app={app}
      onHide={() => {
        isHidden.current = true;
        hide(app);
        // "Back" would show this page from the cache of the router, as if the app were still there.
        router.replace("/");
      }}
    />
  );
}
