"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { createServerClock, type ServerClock } from "./server-clock";

interface ServerTime {
  readonly clock: ServerClock;
  /** The time in the HTML. A part of the page that hydrates late still has to repeat it. */
  readonly firstRender: number;
}

const ServerTimeContext = createContext<ServerTime | null>(null);

/**
 * One clock for all ages of the app. `serverTime` is the database time of the answer that rendered
 * the page. Put it once, around everything that shows an age.
 */
export function ServerClockProvider({
  serverTime,
  children,
}: {
  serverTime: string;
  children?: ReactNode;
}) {
  const [clock] = useState(() => createServerClock(new Date(serverTime)));
  const [firstRender] = useState(() => new Date(serverTime).getTime());
  const value = useMemo(() => ({ clock, firstRender }), [clock, firstRender]);

  useEffect(() => clock.observe(new Date(serverTime)), [clock, serverTime]);

  return <ServerTimeContext value={value}>{children}</ServerTimeContext>;
}

function useServerTime(): ServerTime {
  const value = useContext(ServerTimeContext);
  if (!value) throw new Error("An age needs a ServerClockProvider around it");
  return value;
}

/** The clock itself, to `observe()` the `meta.serverTime` of an answer. */
export const useServerClock = (): ServerClock => useServerTime().clock;

/** The current time of the server in milliseconds. Renders again every minute. */
export function useServerNow(): number {
  const { clock, firstRender } = useServerTime();
  return useSyncExternalStore(clock.subscribe, clock.now, () => firstRender);
}
