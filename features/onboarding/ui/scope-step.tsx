"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon, FolderGit2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useState } from "react";
import { EmptyState } from "@/components/devboard/empty-state";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { components } from "@/platform/http/api-types.gen";
import { ApiError, callApi } from "@/platform/http/client";
import {
  CONNECT,
  type Connection,
  GithubLink,
  hasNoSession,
  IDLE_POLL_MS,
  LEFT_CONNECTED,
  useConnection,
  useKeptFocus,
  WRAPPING_BUTTON,
} from "./connect-step";

type Choices = components["schemas"]["ImportStart"];
type Preview = components["schemas"]["ImportPreview"];
type Grant = NonNullable<Connection["repositorySelection"]>;

const IMPORT = "/onboarding?step=import";
/** Not approved yet (question 23): the text for choices that leave everything out. */
const NOTHING_CHOSEN = "scope.nothingToImport";

const CHOICES = ["import-choices"];
const PREVIEW = "import-preview";
const CHECK_POLL_MS = 2_000;
/** Nothing tells the end of a check that changes nothing (openapi.yaml). */
const LONGEST_CHECK_MS = 15_000;

const isRefusal = (error: Error | null, code: ApiError["code"]) =>
  error instanceof ApiError && error.code === code;

/** Those of the last import, and then what the owner chooses here, also after "Back" (R-004). */
function useChoices() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: CHOICES,
    queryFn: async ({ signal }): Promise<Choices> => {
      const { data } = await callApi("get", "/api/v1/settings", { signal });
      return { includeForks: data.includeForks, includeArchived: data.includeArchived };
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const choose = (change: Partial<Choices>) =>
    client.setQueryData<Choices>(CHOICES, (known) => known && { ...known, ...change });
  return { query, choose };
}

/** Each pair of choices has an answer of its own, so an older one cannot take the place of a newer one. */
const usePreview = (choices: Choices | undefined, isChecking: boolean) =>
  useQuery({
    queryKey: [PREVIEW, choices],
    enabled: choices !== undefined,
    queryFn: async ({ signal }) =>
      (await callApi("get", "/api/v1/import-preview", { signal, query: choices })).data,
    refetchInterval: ({ state }) => {
      if (hasNoSession(state.error)) return false;
      return isChecking ? CHECK_POLL_MS : IDLE_POLL_MS;
    },
  });

/** Looks at GitHub again. Otherwise a new grant is found by the next run, minutes later. */
function useCheck() {
  const [isRunning, setIsRunning] = useState(false);
  const check = useMutation({
    mutationFn: () => callApi("post", "/api/v1/github-connection/checks"),
    networkMode: "always",
    onSuccess: () => setIsRunning(true),
  });

  useEffect(() => {
    if (!isRunning) return;
    const timer = setTimeout(() => setIsRunning(false), LONGEST_CHECK_MS);
    return () => clearTimeout(timer);
  }, [isRunning]);

  return { isRunning, isLoading: isRunning || check.isPending, ...check };
}

/** Ends without an error only if an import runs. */
async function startImport(body: Choices): Promise<void> {
  try {
    await callApi("post", "/api/v1/imports", { body });
  } catch (error) {
    // Without a clear answer the import may have started. A second press would then change nothing.
    const isUnclear = !(error instanceof ApiError) || error.status >= 500;
    if (!isUnclear || !(await isImportRunning())) throw error;
  }
}

async function isImportRunning(): Promise<boolean> {
  try {
    const { data } = await callApi("get", "/api/v1/sync-status");
    return data.activeRun?.kind === "import";
  } catch {
    // The failed start is told instead.
    return false;
  }
}

function useStart() {
  const client = useQueryClient();
  const router = useRouter();
  const start = useMutation({
    mutationFn: startImport,
    // Otherwise a press without a network would wait, and start the import at some later time.
    networkMode: "always",
    // "Back" of the browser then leads to Connect, and not to another start.
    onSuccess: () => router.replace(IMPORT),
    onError: (error) => {
      if (isRefusal(error, "no_visible_apps")) {
        void client.invalidateQueries({ queryKey: [PREVIEW] });
      }
    },
  });

  const { isSuccess } = start;
  useEffect(() => {
    if (!isSuccess) return;
    // It can be an import that ran already, with other choices, and the answer does not tell. So the next
    // visit begins with those that the server has stored.
    return () => client.removeQueries({ queryKey: CHOICES });
  }, [client, isSuccess]);

  return start;
}

/** S1, Scope (R-004). Needs `common` and `onboarding`. */
export function ScopeStep() {
  const t = useTranslations("onboarding");
  const common = useTranslations("common");
  const client = useQueryClient();
  const router = useRouter();
  const resultId = useId();
  const check = useCheck();
  const start = useStart();
  const { data: connection } = useConnection(null, "none");
  const { query, choose } = useChoices();
  const choices = query.data;
  const preview = usePreview(choices, check.isRunning);

  const isDisconnected =
    (connection !== undefined && connection.status !== "connected") ||
    isRefusal(preview.error, "not_connected") ||
    isRefusal(start.error, "not_connected");
  useEffect(() => {
    if (!isDisconnected) return;
    // Connect says why, and what to do.
    client.setQueryData<Connection["status"]>(LEFT_CONNECTED, "connected");
    router.replace(CONNECT);
  }, [client, isDisconnected, router]);

  const asked = choices ? preview : query;
  const counted = choices && preview.data;
  /** Also while it is asked again, or the focus would go with the button. */
  const hasFailed = !counted && !isDisconnected && (asked.isFetched || asked.isPaused);
  // The preview leaves out what is hidden, and the connection counts it.
  const isEmpty = counted !== undefined && counted.granted === 0 && !connection?.grantedCount;
  const isStarting = start.isPending || start.isSuccess;
  const change = (part: Partial<Choices>) => {
    start.reset();
    choose(part);
  };

  return (
    <CardContent {...useKeptFocus()} className="flex flex-col gap-6">
      {!isEmpty && (
        <>
          <GrantChoice connection={connection} />
          {choices ? (
            <div className="grid gap-4">
              <Choice
                label={t("scope.includeForks")}
                help={t("scope.includeForksHelp")}
                checked={choices.includeForks}
                disabled={isStarting}
                onChange={(includeForks) => change({ includeForks })}
              />
              <Choice
                label={t("scope.includeArchived")}
                help={t("scope.includeArchivedHelp")}
                checked={choices.includeArchived}
                disabled={isStarting}
                onChange={(includeArchived) => change({ includeArchived })}
              />
            </div>
          ) : (
            !hasFailed && <Skeleton variant="block" className="h-27" />
          )}
        </>
      )}
      <div className="min-h-5">
        <div id={resultId} role="status" data-slot="scope-result">
          {hasFailed && (
            <Alert variant="destructive" announce={false}>
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription className="min-w-0 wrap-anywhere">
                {t("scope.previewFailed")}
              </AlertDescription>
              <AlertActions>
                <Button
                  variant="link"
                  size="xs"
                  className="px-0 text-sm"
                  loading={asked.isFetching}
                  onClick={() => void asked.refetch()}
                >
                  {common("retry")}
                </Button>
              </AlertActions>
            </Alert>
          )}
          {isEmpty && (
            <EmptyState
              compact
              className="max-md:px-0"
              icon={FolderGit2Icon}
              headingLevel={3}
              title={t("scope.empty.heading")}
              description={t("scope.empty.body")}
              actions={
                <>
                  {connection?.manageUrl && (
                    <Button asChild size="lg" className={WRAPPING_BUTTON}>
                      <GithubLink href={connection.manageUrl}>
                        {common("openGithubAppSettings")}
                      </GithubLink>
                    </Button>
                  )}
                  <Button
                    size="lg"
                    variant="outline"
                    className={WRAPPING_BUTTON}
                    loading={check.isLoading}
                    onClick={() => check.mutate()}
                  >
                    {common("checkAgain")}
                  </Button>
                </>
              }
            />
          )}
          {counted && !isEmpty && <Count preview={counted} />}
        </div>
        {!counted && !hasFailed && <Skeleton data-slot="scope-loading" className="h-5 max-w-80" />}
      </div>
      {isEmpty && check.isError && <Failure text={t("connect.statusFailed")} />}
      {start.isError && !isDisconnected && <Failure text={t("scope.startFailed")} />}
      <p className="text-muted-foreground">{t("connect.personalOnly")}</p>
      <div className="flex flex-col-reverse gap-3 md:flex-row">
        <Button size="lg" variant="ghost" onClick={() => router.push(CONNECT)}>
          {common("back")}
        </Button>
        {!isEmpty && (
          <Button
            size="lg"
            loading={isStarting}
            aria-disabled={!counted || counted.willImport === 0}
            aria-describedby={resultId}
            onClick={() => choices && start.mutate(choices)}
          >
            {t("scope.start")}
          </Button>
        )}
      </div>
    </CardContent>
  );
}

function Failure({ text }: { text: string }) {
  return (
    <Alert variant="destructive" announce>
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription className="min-w-0 wrap-anywhere">{text}</AlertDescription>
    </Alert>
  );
}

/** How many repositories an import would bring, and what the choices and a purge leave out. */
function Count({ preview }: { preview: Preview }) {
  const t = useTranslations("onboarding");
  const { list } = useFormatter();
  const { willImport: count, granted, excludedForks, excludedArchived, purged } = preview;
  if (count === 0 && granted > 0) return <p>{t(NOTHING_CHOSEN)}</p>;

  const excluded = [
    ...(excludedForks > 0 ? [t("scope.excludedForks", { count: excludedForks })] : []),
    ...(excludedArchived > 0 ? [t("scope.excludedArchived", { count: excludedArchived })] : []),
    ...(purged > 0 ? [t("scope.excludedPurged", { count: purged })] : []),
  ];
  return (
    <p className="font-medium">
      {excluded.length > 0
        ? t("scope.previewWithExclusions", { count, exclusions: list(excluded) })
        : t("scope.preview", { count })}
    </p>
  );
}

interface ChoiceProps {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (isChecked: boolean) => void;
}

function Choice({ label, help, checked, disabled, onChange }: ChoiceProps) {
  const id = useId();

  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-describedby={`${id}-help`}
      />
      {/* With large text it gets a line of its own, because no word fits beside the switch. */}
      <div className="grid min-w-0 flex-1 basis-40 gap-1">
        <Label htmlFor={id} className="leading-5">
          {label}
        </Label>
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          {help}
        </p>
      </div>
    </div>
  );
}

/** Shows what GitHub granted. Another choice changes nothing and leads to GitHub, which controls it. */
function GrantChoice({ connection }: { connection: Connection | undefined }) {
  const t = useTranslations("onboarding.scope");
  const common = useTranslations("common");
  const id = useId();
  const [picked, setPicked] = useState<Grant>();
  const granted = connection?.repositorySelection ?? undefined;
  const isOther = picked !== undefined && granted !== undefined && picked !== granted;

  const option = (value: Grant, label: ReactNode) => (
    <div className="flex items-center">
      <RadioGroupItem id={`${id}-${value}`} value={value} />
      {/* The label is part of the target: 44 px high on a phone. */}
      <Label
        htmlFor={`${id}-${value}`}
        className="flex min-h-8 min-w-0 flex-1 items-center ps-2 max-md:min-h-11"
      >
        {label}
      </Label>
    </div>
  );
  return (
    <div className="grid gap-2">
      <p id={id} className="font-medium">
        {t("repositories")}
      </p>
      <RadioGroup
        aria-labelledby={id}
        className="gap-1 max-md:gap-0"
        value={picked ?? granted ?? ""}
        onValueChange={(value) => setPicked(value === "all" ? "all" : "selected")}
      >
        {option("all", t("all"))}
        {option("selected", t("selected"))}
      </RadioGroup>
      <div role="status" className="grid justify-items-start gap-1 text-sm">
        {isOther && (
          <>
            <p>{t("controlledByGithub")}</p>
            {connection?.manageUrl && (
              <GithubLink
                href={connection.manageUrl}
                className="py-0.5 font-medium text-primary underline underline-offset-4"
              >
                {common("openGithubAppSettings")}
              </GithubLink>
            )}
          </>
        )}
      </div>
    </div>
  );
}
