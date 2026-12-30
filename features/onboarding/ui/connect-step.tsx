"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  LockIcon,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { components } from "@/platform/http/api-types.gen";
import { ApiError, callApi } from "@/platform/http/client";
import { STEP_HEADING } from "./stepper";

export type Connection = components["schemas"]["GithubConnection"];
type Status = Connection["status"];

const CONNECTION = ["github-connection"];
/** Holds the status "connected" when Scope has led back here because the connection has ended. */
export const LEFT_CONNECTED = ["left-connected"];
export const CONNECT = "/onboarding";
const NEXT_STEP = "/onboarding?step=scope";
const PERMISSIONS = ["metadata", "contents", "issues", "pull_requests"] as const;

const CHECK_POLL_MS = 2_000;
/** Without a check, for what changes on GitHub or in another tab. */
export const IDLE_POLL_MS = 10_000;
/** A check that fails leaves the status `checking` until the next run, minutes later. */
const LONGEST_CHECK_MS = 30_000;
/** Every other status stays the same during a check, and nothing tells its end (openapi.yaml). */
const LONGEST_RECHECK_MS = 15_000;

/** For a large button whose text needs more than one line on a phone with large text. */
export const WRAPPING_BUTTON =
  "h-auto min-h-(--density-control-lg) px-2 py-2 text-center whitespace-normal md:px-6";

export const hasNoSession = (error: Error | null) =>
  error instanceof ApiError && error.code === "unauthenticated";

/** What the owner has asked for: nothing, a check that may still run, or one without a result. */
type Ask = "none" | "waiting" | "failed";
const isWaiting = (ask: Ask, status: Status | undefined) =>
  ask === "waiting" || (ask === "none" && status === "checking");

export function useConnection(initial: Connection | null, ask: Ask) {
  return useQuery({
    queryKey: CONNECTION,
    queryFn: async ({ signal }) =>
      (await callApi("get", "/api/v1/github-connection", { signal })).data,
    initialData: initial ?? undefined,
    // Otherwise "Back" can begin with the old state of the page, and its change would lead on to Scope again.
    gcTime: Infinity,
    refetchInterval: ({ state }) => {
      if (hasNoSession(state.error)) return false;
      return isWaiting(ask, state.data?.status) ? CHECK_POLL_MS : IDLE_POLL_MS;
    },
  });
}

/** The connection, what has changed since the page is open, and "Check again". */
function useChecks(initial: Connection | null) {
  const client = useQueryClient();
  const [ask, setAsk] = useState<Ask>("none");
  /** How many checks have ended without a change. */
  const [unchanged, setUnchanged] = useState(0);
  /** Not `initial`, because a later visit begins with what is already known here. */
  const [seen, setSeen] = useState<{ status?: Status | undefined; before?: Status | undefined }>(
    () => ({ status: client.getQueryData<Status>(LEFT_CONNECTED) }),
  );

  const check = useMutation({
    mutationFn: async () => (await callApi("post", "/api/v1/github-connection/checks")).data,
    // Otherwise a press without a network would wait, and look like a check.
    networkMode: "always",
    onMutate: () => setAsk("waiting"),
    onError: () => setAsk("failed"),
    onSuccess: async (answer) => {
      // An answer that is still on its way may be older.
      await client.cancelQueries({ queryKey: CONNECTION });
      client.setQueryData(CONNECTION, answer);
    },
  });

  const query = useConnection(initial, ask);
  const status = query.data?.status;
  if (status !== seen.status) {
    setSeen({ status, before: seen.status });
    setAsk("none");
  }

  const isChecking = isWaiting(ask, status);
  const isTimed = isChecking && !check.isPending;
  useEffect(() => {
    if (!isTimed) return;
    const end = () => {
      if (status === "checking") return setAsk("failed");
      setAsk("none");
      setUnchanged((count) => count + 1);
    };
    const longest = status === "checking" ? LONGEST_CHECK_MS : LONGEST_RECHECK_MS;
    const timer = setTimeout(end, longest);
    return () => clearTimeout(timer);
  }, [isTimed, status]);

  return {
    ...{ query, isChecking, unchanged, before: seen.before },
    hasFailed: ask === "failed",
    checkAgain: () => check.mutate(),
  };
}

/** When a change takes away the control that has the focus, the heading of the step gets it. */
export function useKeptFocus() {
  const last = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const isLost = last.current !== null && !last.current.isConnected;
    if (!isLost) return;
    last.current = null;
    document.getElementById(STEP_HEADING)?.focus();
  });

  return {
    onFocus: ({ target }: { target: Element }) => (last.current = target),
    onBlur: ({ target }: { target: Element }) => {
      // A control that is taken away also tells that it lost the focus.
      if (target.isConnected) last.current = null;
    },
  };
}

/** The message about a status that DevBoard cannot sync with. */
function problemOf(status: Status | undefined, before: Status | undefined, isReturn: boolean) {
  if (status === "excess_permissions") return "sync.excessPermissions";
  if (status === "suspended") return "settings.account.suspendedHelp";
  if (status !== "not_installed") return undefined;
  if (before === undefined) return isReturn ? "onboarding.connect.notInstalled" : undefined;
  // Only a check that found nothing is an installation that did not finish.
  return before === "checking"
    ? "onboarding.connect.notInstalled"
    : "settings.account.notInstalledHelp";
}

export interface ConnectStepProps {
  /** What the server has read for this page, or `null` if it could not. */
  initial: Connection | null;
  /** Whether the address is that of the way back from GitHub, which has started a check. */
  isReturn: boolean;
}

/**
 * Whether this visit is the way back from GitHub. It counts once: the address loses its step, so a reload,
 * "Back" and a bookmark find another one. Anybody can link to the address. Then the page shows a message, or
 * goes on to Scope if the App is installed, and does nothing else.
 */
function useReturn(isReturn: boolean): boolean {
  // The router can show the page again as the server gave it, but then with the address of that moment.
  const [isNow] = useState(
    () => isReturn && (typeof window === "undefined" || window.location.search !== ""),
  );
  useEffect(() => {
    // With the state of the router, or it does not show this page again on "Back".
    if (isNow) window.history.replaceState(window.history.state, "", CONNECT);
  }, [isNow]);
  return isNow;
}

/** S1, Connect (R-003, R-004). Needs `common`, `onboarding`, `settings` and `sync`. */
export function ConnectStep({ initial, ...props }: ConnectStepProps) {
  const t = useTranslations();
  const router = useRouter();
  const { query, isChecking, unchanged, before, hasFailed, checkAgain } = useChecks(initial);
  const isReturn = useReturn(props.isReturn);
  const { data } = query;
  const status = data?.status;
  const hasSyncError = data?.lastSyncError === "connection_error";
  /** Also while it is asked again, or the focus would go with the button. */
  const isUnknown = !data && (query.isFetched || query.isPaused);
  const problem = problemOf(status, before, isReturn);

  // The check of a return can end before the page has the first state.
  const hasArrived = before !== undefined || isReturn;
  const goesOn = status === "connected" && hasArrived;
  useEffect(() => {
    if (goesOn) router.push(NEXT_STEP);
  }, [goesOn, router]);

  const isNotFinished = problem === "onboarding.connect.notInstalled";
  const canCheck = status === "checking" || problem !== undefined;
  return (
    <CardContent {...useKeptFocus()}>
      {/* It reads each new line once. A text that stays after a check comes again, so that it is read again. */}
      <div
        role="status"
        aria-atomic="false"
        aria-busy={!data && !isUnknown}
        className="grid gap-3 not-empty:mb-6"
      >
        {hasSyncError && (
          <Problem
            text={t("sync.reason.connection_error")}
            // The other message has the same link.
            manageUrl={problem ? null : data.manageUrl}
          />
        )}
        {problem && (
          <Problem
            key={problem}
            text={t(problem)}
            round={unchanged}
            manageUrl={data?.manageUrl ?? null}
          />
        )}
        {(hasFailed || isUnknown) && <Problem text={t("onboarding.connect.statusFailed")} />}
        {isChecking && (
          <Line icon={LoaderCircleIcon} className="animate-spin">
            {t("onboarding.connect.checking")}
          </Line>
        )}
        {status === "connected" && (
          <Line icon={CircleCheckIcon} className="text-success">
            {t("onboarding.connect.installed")}
          </Line>
        )}
      </div>
      <div className="flex flex-col gap-6">
        <Permissions />
        <p className="text-muted-foreground">{t("onboarding.connect.personalOnly")}</p>
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap">
          {!data && !isUnknown && (
            <Skeleton variant="block" className="h-(--density-control-lg) md:max-w-72" />
          )}
          {data?.status === "not_installed" && (
            <Button asChild size="lg" className={WRAPPING_BUTTON}>
              <GithubLink href={data.installUrl}>{t("onboarding.connect.install")}</GithubLink>
            </Button>
          )}
          {(canCheck || isUnknown) && (
            <Button
              size="lg"
              variant={status === "not_installed" ? "outline" : "default"}
              className={WRAPPING_BUTTON}
              loading={isUnknown ? query.isFetching : isChecking}
              onClick={isUnknown ? () => void query.refetch() : checkAgain}
            >
              {t(isUnknown || isNotFinished ? "common.retry" : "common.checkAgain")}
            </Button>
          )}
          {status === "connected" && (
            <Button size="lg" onClick={() => router.push(NEXT_STEP)}>
              {t("common.continue")}
            </Button>
          )}
        </div>
      </div>
    </CardContent>
  );
}

/** It has no role of its own, because the region around it announces it. */
function Problem({
  text,
  round = 0,
  manageUrl = null,
}: {
  text: string;
  /** Another number puts the text into the page anew. */
  round?: number;
  /** The page on GitHub where this can be changed. */
  manageUrl?: string | null;
}) {
  const t = useTranslations("common");

  return (
    <Alert variant="destructive" announce={false}>
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription key={round} className="min-w-0 wrap-anywhere">
        {text}
      </AlertDescription>
      {manageUrl && (
        <AlertActions>
          <GithubLink href={manageUrl} className="py-0.5 font-medium">
            {t("openGithubAppSettings")}
          </GithubLink>
        </AlertActions>
      )}
    </Alert>
  );
}

function Line({
  icon: Icon,
  className,
  children,
}: {
  icon: LucideIcon;
  className: string;
  children: ReactNode;
}) {
  return (
    <p className="flex items-center gap-2 font-medium">
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", className)} />
      {children}
    </p>
  );
}

export function GithubLink({ children, ...props }: ComponentProps<"a"> & { children: string }) {
  const t = useTranslations("common");

  return (
    <a {...props} target="_blank" rel="noopener noreferrer">
      <span className="min-w-0 wrap-anywhere">
        {children.slice(0, -1)}
        {/* Otherwise the sign can stand alone in the next line. A whole word can be too long for one line. */}
        <span className="whitespace-nowrap">
          {children.slice(-1)}
          <ExternalLinkIcon aria-hidden="true" className="ms-1.5 inline size-3 align-baseline" />
        </span>{" "}
        <span className="sr-only">{t("opensGithub")}</span>
      </span>
    </a>
  );
}

/** The permissions of FR-2, which no answer of the server changes, and what each one is for. */
function Permissions() {
  const t = useTranslations("onboarding.connect");

  return (
    <div className="grid grid-cols-1 gap-3">
      <ul aria-labelledby={STEP_HEADING} className="divide-y rounded-md border">
        {PERMISSIONS.map((name) => (
          <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
            {/* With large text the name gets a line of its own below the sign. */}
            <span className="flex min-w-0 grow flex-wrap items-center gap-x-3">
              <LockIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 basis-24 wrap-anywhere">
                {t(`permissions.${name}`)}
              </span>
            </span>
            <Badge variant="outline">{t("permissionRead")}</Badge>
          </li>
        ))}
      </ul>
      <Collapsible className="group">
        <CollapsibleTrigger>
          {t("why")}
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 transition-transform duration-(--motion-duration-fast) ease-standard group-data-[state=open]:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-3 pt-3 text-sm">
          <p>{t("whyIntro")}</p>
          <dl className="grid gap-2">
            {PERMISSIONS.map((name) => (
              <div key={name}>
                <dt className="font-medium">{t(`permissions.${name}`)}</dt>
                <dd className="text-muted-foreground">{t(`whyPermissions.${name}`)}</dd>
              </div>
            ))}
          </dl>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
