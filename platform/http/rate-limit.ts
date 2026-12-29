import "server-only";
import type { RateLimitGroup } from "@/platform/logging/security-events";
import type { paths } from "./api-types.gen";
import { UNKNOWN_CLIENT } from "./client-ip";

/** Requests per minute and client (architecture §8). */
export const RATE_LIMITS: Readonly<Record<RateLimitGroup, number>> = {
  auth: 10,
  sync_and_import: 10,
  purge_and_deletion: 5,
  deletion_status: 20,
  other_changes: 60,
  reads: 300,
  webhooks: 600,
};

const SECOND_MS = 1_000;
const WINDOW_MS = 60 * SECOND_MS;
/** For each counter and kind of client. An entry holds at most as many times as the limit of its counter. */
const MAX_CLIENTS = 5_000;

type RouteGroups = Readonly<Record<"read" | "change", RateLimitGroup>>;
const USUAL: RouteGroups = { read: "reads", change: "other_changes" };
const STARTS_SYNC: RouteGroups = { read: "reads", change: "sync_and_import" };
const always = (group: RateLimitGroup): RouteGroups => ({ read: group, change: group });

/** Lists every path of the contract. A new path without a group is a type error. */
const ROUTE_GROUPS: Readonly<Record<keyof paths, RouteGroups>> = {
  "/api/v1/apps": USUAL,
  "/api/v1/apps/{appId}": USUAL,
  "/api/v1/apps/{appId}/attention": USUAL,
  "/api/v1/apps/{appId}/purge": always("purge_and_deletion"),
  "/api/v1/excluded-repositories": USUAL,
  "/api/v1/excluded-repositories/{githubRepoId}": USUAL,
  "/api/v1/inbox-items": USUAL,
  "/api/v1/inbox-items/{itemId}/dismissal": USUAL,
  "/api/v1/sync-status": USUAL,
  "/api/v1/sync-runs": STARTS_SYNC,
  "/api/v1/sync-runs/{runId}": USUAL,
  "/api/v1/sync-runs/{runId}/retry": STARTS_SYNC,
  "/api/v1/github-connection": USUAL,
  "/api/v1/github-connection/checks": STARTS_SYNC,
  "/api/v1/import-preview": USUAL,
  "/api/v1/imports": STARTS_SYNC,
  "/api/v1/settings": USUAL,
  "/api/v1/rate-limits": USUAL,
  "/api/v1/usage-events": USUAL,
  "/api/v1/sessions": USUAL,
  "/api/v1/session": USUAL,
  "/api/v1/instance/deletion": always("purge_and_deletion"),
  "/api/v1/instance/deletion/{deletionId}": always("deletion_status"),
  "/api/webhooks/github": always("webhooks"),
  "/auth/github/start": always("auth"),
  "/auth/github/callback": always("auth"),
  "/github/setup": USUAL,
  "/healthz": USUAL,
  "/readyz": USUAL,
};
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * What the limiter counts apart. Probes and pages are reads with the same limit, but without trusted
 * proxies all clients share a counter, and nobody may use up the one of the probes or of the pages by
 * reading other routes.
 */
export type RateLimitCounter = RateLimitGroup | "probes" | "pages";
const PROBES = new Set<keyof paths>(["/healthz", "/readyz"]);

export function rateLimitGroupOf(route: keyof paths, method: string): RateLimitGroup {
  // The type already refuses other routes. This check also holds for a cast.
  if (!Object.hasOwn(ROUTE_GROUPS, route)) throw new TypeError("The route has no rate limit");
  return ROUTE_GROUPS[route][READ_METHODS.has(method) ? "read" : "change"];
}

export function rateLimitCounterOf(route: keyof paths, method: string): RateLimitCounter {
  const group = rateLimitGroupOf(route, method);
  return PROBES.has(route) ? "probes" : group;
}

const limitOf = (counter: RateLimitCounter): number =>
  RATE_LIMITS[counter === "probes" || counter === "pages" ? "reads" : counter];

type ClientKind = "ipv4" | "ipv6" | "unknown";

/** Reads the kind from a key of `clientKeyFrom()`, which writes a mapped IPv4 address as IPv4. */
function kindOf(client: string): ClientKind {
  if (client === UNKNOWN_CLIENT) return "unknown";
  return client.includes(":") ? "ipv6" : "ipv4";
}

interface Counters {
  /** Times of the accepted requests of each client. The client with the oldest last one is first. */
  readonly clients: Map<string, readonly number[]>;
  /** The same for all clients that came while `clients` was full. */
  shared: readonly number[];
}

export interface RateLimiter {
  /**
   * Counts a request and returns `undefined`, or refuses it and returns the seconds to wait. `client` is
   * a key of `clientKeyFrom()`.
   */
  readonly take: (counter: RateLimitCounter, client: string) => number | undefined;
  /** The number of clients that are remembered, in all counters. */
  readonly size: () => number;
}

/**
 * Counts requests in the memory of this process. No minute holds more accepted requests of a client
 * than the limit.
 *
 * A full store forgets nobody early, because that would give a client its requests back. New clients
 * share one counter instead, until entries are a minute old. IPv4, IPv6 and clients without a trusted
 * address have separate stores, so a flood over one kind cannot block new clients of another.
 */
export function createRateLimiter({
  now = () => performance.now(),
  maxClients = MAX_CLIENTS,
}: { readonly now?: () => number; readonly maxClients?: number } = {}): RateLimiter {
  const stores = new Map<`${RateLimitCounter} ${ClientKind}`, Counters>();

  const countersOf = (counter: RateLimitCounter, client: string): Counters => {
    const store = `${counter} ${kindOf(client)}` as const;
    const counters = stores.get(store) ?? { clients: new Map(), shared: [] };
    stores.set(store, counters);
    return counters;
  };

  return {
    take(counter, client) {
      const time = now();
      const isRecent = (accepted: number) => time - accepted < WINDOW_MS;
      const counters = countersOf(counter, client);
      const { clients } = counters;
      forgetOld(clients, isRecent);

      const known = clients.get(client);
      // A new client may have used the shared counter a moment ago, so it starts from there.
      const recent = (known ?? counters.shared).filter(isRecent);
      const [oldest] = recent;
      if (oldest !== undefined && recent.length >= limitOf(counter)) {
        return Math.ceil((oldest + WINDOW_MS - time) / SECOND_MS);
      }

      const accepted = [...recent, time];
      if (known || clients.size < maxClients) {
        clients.delete(client);
        clients.set(client, accepted);
      } else {
        counters.shared = accepted;
      }
      return undefined;
    },
    size: () => [...stores.values()].reduce((sum, { clients }) => sum + clients.size, 0),
  };
}

function forgetOld(clients: Counters["clients"], isRecent: (time: number) => boolean): void {
  for (const [client, accepted] of clients) {
    if (accepted.some(isRecent)) return;
    clients.delete(client);
  }
}
