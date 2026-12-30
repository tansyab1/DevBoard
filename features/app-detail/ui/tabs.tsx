"use client";

import { CircleXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { catchError, type ErrorInfo } from "next/error";
import { usePathname, useRouter } from "next/navigation";
import {
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useTransition,
} from "react";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const TABS = ["overview", "releases", "community", "trends"] as const;
export type AppTab = (typeof TABS)[number];

const PANEL = "[role=tabpanel]";

/** The four tabs of S3. Each one is a page of its own, and `children` is the page that is open. */
export function AppTabs({ children }: { children: ReactNode }) {
  const t = useTranslations("appDetail.tabs");
  const router = useRouter();
  // "/apps/{owner}/{repo}" and maybe "/{tab}".
  const parts = usePathname().split("/");
  const open = TABS.find((tab) => tab === parts[4]) ?? "overview";
  const [chosen, choose] = useOptimistic<AppTab>(open);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const [isMoving, move] = useTransition();
  // A click tells of its tab twice, on the press and on the focus. "Back" needs one step for it.
  const target = useRef<AppTab>(open);
  useLayoutEffect(() => {
    // While pages are on their way, the last tab that was asked for counts.
    if (!isMoving) target.current = open;
  }, [isMoving, open]);

  const app = parts.slice(0, 4).join("/");
  const addressOf = (tab: AppTab) => (tab === "overview" ? app : `${app}/${tab}`);

  const go = (tab: AppTab) => {
    if (tab === target.current) return;
    target.current = tab;
    const top = root.current?.getBoundingClientRect().top ?? 0;
    // The list sticks to the top bar. The new panel would start somewhere in its middle.
    if (top < (list.current?.getBoundingClientRect().top ?? 0)) root.current?.scrollIntoView();
    move(() => {
      choose(tab);
      router.push(addressOf(tab), { scroll: false });
    });
  };

  return (
    <Tabs ref={root} value={chosen} onValueChange={(tab) => go(tab as AppTab)}>
      <TabsList
        ref={list}
        aria-label={t("label")}
        className="sticky top-(--shell-top-bar-height) z-(--z-sticky) bg-background"
      >
        {TABS.map((tab) => (
          // Not a `Link`, which would fetch pages that nobody has asked for.
          <TabsTrigger key={tab} value={tab} href={addressOf(tab)}>
            {t(tab)}
          </TabsTrigger>
        ))}
      </TabsList>
      {TABS.map((tab) => (
        <TabsContent key={tab} value={tab} aria-busy={tab !== open} className="mt-2 pt-4">
          {tab === open ? children : <PanelSkeleton tab={tab} />}
        </TabsContent>
      ))}
    </Tabs>
  );
}

export interface PartProps {
  /** What the part says if it cannot be shown, for example "Couldn't load releases." */
  failure: string;
  fallback: ReactNode;
  children: ReactNode;
}

/** A piece of a panel that loads and fails alone, so that everything around it goes on working. */
export function Part({ failure, fallback, children }: PartProps) {
  return (
    <Boundary failure={failure}>
      <Suspense fallback={<div aria-busy="true">{fallback}</div>}>{children}</Suspense>
    </Boundary>
  );
}

const Boundary = catchError(({ failure }: { failure: string }, { retry }: ErrorInfo) => (
  <PartFailed failure={failure} onRetry={retry} />
));

/** Without `onRetry`, "Retry" reads the page again. */
export function PartFailed({ failure, onRetry }: { failure: string; onRetry?: () => void }) {
  const t = useTranslations("common");
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  const alert = useRef<HTMLDivElement>(null);
  const hasRetried = useRef(false);

  useLayoutEffect(() => {
    const panel = alert.current?.closest<HTMLElement>(PANEL);
    return () => {
      // The button is gone with the alert, and the focus would go with it.
      if (hasRetried.current) panel?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <Alert ref={alert} variant="destructive" announce>
      <CircleXIcon aria-hidden="true" />
      <AlertDescription>{failure}</AlertDescription>
      <AlertActions>
        <Button
          variant="link"
          size="sm"
          className="px-0"
          loading={isLoading}
          onClick={() => {
            hasRetried.current = true;
            startLoading(onRetry ?? (() => router.refresh()));
          }}
        >
          {t("retry")}
        </Button>
      </AlertActions>
    </Alert>
  );
}

/** The 8/4 grid of the first tab. Below 1024 px the two cards stand between the two texts. */
export function OverviewGrid(props: Record<"roadmap" | "cards" | "journeys", ReactNode>) {
  return (
    <div className="grid gap-6 lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
      <div className="min-w-0 empty:hidden lg:col-span-8">{props.roadmap}</div>
      <div className="grid min-w-0 items-start gap-6 empty:hidden md:max-lg:grid-cols-2 lg:col-span-4 lg:row-span-2">
        {props.cards}
      </div>
      <div className="min-w-0 empty:hidden lg:col-span-8">{props.journeys}</div>
    </div>
  );
}

/** Stands for a heading and `rows` lines or boxes under it. */
export function SectionSkeleton({ rows = 1, isList }: { rows?: number; isList?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-6 w-40 max-w-full" />
      {Array.from({ length: rows }, (_, row) =>
        isList ? <Skeleton key={row} variant="block" className="h-20" /> : <Skeleton key={row} />,
      )}
    </div>
  );
}

const text = <SectionSkeleton rows={6} />;
const card = <SectionSkeleton isList />;

/** What a panel shows until its page is there, in the layout that the page will have. */
export function PanelSkeleton({ tab }: { tab: AppTab }) {
  if (tab === "overview")
    return (
      <OverviewGrid
        roadmap={text}
        cards={
          <>
            {card}
            {card}
          </>
        }
        journeys={text}
      />
    );
  if (tab === "trends")
    return (
      <div className="grid gap-6 lg:grid-cols-2">
        {["stars", "forks", "issues", "contributors"].map((series) => (
          <Skeleton key={series} variant="chart" />
        ))}
      </div>
    );
  return <SectionSkeleton rows={4} isList />;
}
