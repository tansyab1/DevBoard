import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError, callApi, NoAnswerError, type ProblemCode } from "@/platform/http/client";

const REPEATS = 3;
/** So that a connection that is lost for a moment does not use up all of them. */
const PAUSE_MS = 1_000;
/** How often it waits because of too many requests, which is none of the repeats. */
const LIMIT_WAITS = 3;
const SERVER_ERROR = 500;

/** How a purge ended (R-008, R-009). */
export type PurgeEnd =
  | "purged"
  /** The app is visible, so nothing was done. */
  | "visible"
  /** The server says that it took everything back. */
  | "rolledBack"
  /** Nobody knows. */
  | "unknown"
  /** The server did not begin. */
  | { readonly refusal: ProblemCode; readonly retryAfterSeconds?: number };

/** Asks once. Without a result it is not known whether the app is gone. */
async function ask(appId: string): Promise<PurgeEnd> {
  try {
    await callApi("post", "/api/v1/apps/{appId}/purge", { path: { appId } });
    return "purged";
  } catch (error) {
    if (error instanceof NoAnswerError) return "unknown";
    // The owner hears nothing of these here: without a session the page is being left.
    if (!(error instanceof ApiError) || error.code === "unauthenticated") throw error;
    if (error.code === "app_visible") return "visible";
    if (error.code === "rolled_back") return "rolledBack";
    const { code: refusal, retryAfterSeconds } = error;
    return error.status < SERVER_ERROR ? { refusal, retryAfterSeconds } : "unknown";
  }
}

/** The same request finds out what an earlier one did. Any refusal is about the repeat alone. */
async function check(appId: string): Promise<PurgeEnd> {
  let pause = PAUSE_MS;
  for (let [repeats, waits] = [0, 0]; repeats < REPEATS;) {
    await new Promise((resolve) => setTimeout(resolve, pause));
    const end = await ask(appId);
    pause = PAUSE_MS;
    if (typeof end === "object" && end.refusal === "rate_limited" && waits < LIMIT_WAITS) {
      waits += 1;
      pause = Math.max(PAUSE_MS, (end.retryAfterSeconds ?? 0) * 1_000);
      continue;
    }
    repeats += 1;
    if (typeof end === "object") {
      // The earlier request has deleted the app.
      if (end.refusal === "not_found") return "purged";
    } else if (end !== "unknown") return end;
  }
  return "unknown";
}

interface PurgeApp {
  readonly id: string;
}

/**
 * The purge of one app. It goes on to its end when the owner has left the page, also through the waits for a 429,
 * and calls `onEnd` then. That is on purpose: the owner has confirmed the purge, only a repeat finds out how it
 * ended, and without its end the lists could go on showing an app that is gone.
 */
export function usePurge<App extends PurgeApp>(app: App, onEnd: (end: PurgeEnd) => void) {
  const [isChecking, setIsChecking] = useState(false);
  /** The page hears of a request a moment after it has begun, and a second press can come before. */
  const isRunning = useRef(false);
  const { mutate, data, isPending } = useMutation({
    // Without a connection it goes out all the same, or it would wait and purge at some later time.
    networkMode: "always",
    mutationFn: async (isFirst: boolean) => {
      const first = isFirst ? await ask(app.id) : "unknown";
      if (first !== "unknown") return first;
      setIsChecking(true);
      return check(app.id);
    },
    onSuccess: onEnd,
    onSettled: () => {
      isRunning.current = false;
      setIsChecking(false);
    },
  });
  const start = (isFirst: boolean) => {
    if (isRunning.current) return;
    isRunning.current = true;
    mutate(isFirst);
  };

  return {
    /** `null` until it has ended, and from the next try on. */
    end: isPending ? null : (data ?? null),
    isPending,
    isChecking: isPending && isChecking,
    purge: () => start(true),
    /** For an end that nobody knows: asks again, and says nothing before it knows. */
    checkAgain: () => start(false),
  };
}
