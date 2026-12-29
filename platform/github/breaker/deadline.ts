import type { GatewayClock, Probe } from "../gateway";

/** More than the 15 seconds that a new token may take and the 15 seconds of the request after it. */
const PROBE_DEADLINE_MS = 45_000;

/** Says nothing about GitHub: the call may have waited for the budget or for the database. */
class ProbeDeadlineError extends Error {
  override readonly name = "ProbeDeadlineError";
  readonly code = "probe_deadline";
}

/** A probe whose calls fail at the deadline. What comes after it is ignored. */
export function withDeadline(probe: Probe, clock: GatewayClock): Probe {
  async function limit<T>(call: () => Promise<T>): Promise<T> {
    const done = new AbortController();
    const deadline = async () => {
      await clock.wait(PROBE_DEADLINE_MS, done.signal);
      throw new ProbeDeadlineError("A test request took too long");
    };
    try {
      return await Promise.race([call(), deadline()]);
    } finally {
      done.abort();
    }
  }
  return {
    apps: () => limit(() => probe.apps()),
    ask: (request, repository) => limit(() => probe.ask(request, repository)),
    askRateLimit: () => limit(() => probe.askRateLimit()),
  };
}
