import { parseUrlState, type UrlState, writeUrlState } from "../../domain/url-state";

/** Safari refuses more than 100 changes of the address in 30 seconds, and a held key makes more. */
const WRITE_PAUSE_MS = 400;

/**
 * The state of the toolbar. The address holds it too, but typed text reaches the address only after a
 * pause, so the list follows this store. It uses the history of the browser and not the router: every app
 * is in the page already, so nothing is asked from the server.
 *
 * Limits: Back within the pause drops the last typed text, and Forward does not bring it back. Text that is
 * typed before the scripts of the page have started is lost.
 */
export function createUrlStore(search: string) {
  let state = parseUrlState(search);
  let page = "";
  /** The query part that this store knows from the address, or has written there. */
  let known = search;
  let pause: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const set = (next: UrlState) => {
    if (writeUrlState("", next) === writeUrlState("", state)) return;
    state = next;
    listeners.forEach((listener) => listener());
  };
  const stopWaiting = () => {
    clearTimeout(pause);
    pause = undefined;
  };
  const write = (change: "pushState" | "replaceState") => {
    stopWaiting();
    const { pathname, search: now, hash } = window.location;
    const next = writeUrlState(now, state);
    // A link may already have led to another page.
    if (pathname !== page || next === now) return;
    known = next;
    window.history[change](null, "", pathname + next + hash);
  };
  /** Writes text that waits for its pause. */
  const flush = () => {
    if (pause !== undefined) write("replaceState");
  };
  /** Back, Forward or a link: the address decides. */
  const adopt = () => {
    if (window.location.pathname !== page) return;
    known = window.location.search;
    set(parseUrlState(known));
  };

  return {
    read: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Typed text. The list follows at once. */
    type: (query: string) => {
      set({ ...state, query });
      stopWaiting();
      pause = setTimeout(() => write("replaceState"), WRITE_PAUSE_MS);
    },
    /** A choice, which Back takes back. */
    choose: (change: Partial<UrlState>) => {
      flush();
      set({ ...state, ...change });
      write("pushState");
    },
    flush,
    /** Next.js has a new address. Its own changes come back here too, some of them late. */
    addressChanged: () => {
      if (window.location.search !== known) adopt();
    },
    start: () => {
      page = window.location.pathname;
      adopt();
      window.addEventListener("popstate", adopt);
      return () => {
        flush();
        window.removeEventListener("popstate", adopt);
      };
    },
  };
}
