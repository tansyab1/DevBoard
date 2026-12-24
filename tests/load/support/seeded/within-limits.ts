import { check, fail } from "k6";
import exec from "k6/execution";
import http from "k6/http";
import { expectedLoad, limitsFor } from "../limits.mjs";
import { APP_URL, asOwner, signIn } from "../session.mjs";

/*
 * Part of `pnpm test:load --prove`: this load test must pass. It sends 150 changes in 15 seconds, more than
 * one address may send in a minute, so it also shows that the harness spreads the load over addresses.
 */
export const options = {
  scenarios: expectedLoad("15s"),
  thresholds: { ...limitsFor("read", "write"), checks: ["rate==1"] },
};

/** From a range that is reserved for documentation, so nobody has this address. */
const OUTSIDE = "http://192.0.2.1/";

export function setup() {
  const { error } = http.get(OUTSIDE, { timeout: "5s" });
  if (!error.includes("blacklisted")) fail(`An outside address was not refused: ${error}`);
  return { session: signIn() };
}

export default function sendOne({ session }: ReturnType<typeof setup>) {
  if (exec.scenario.iterationInTest % 2 === 0) {
    const page = http.get(`${APP_URL}/`, asOwner(session, "read"));
    check(page, { "the page arrives": ({ status }) => status === 200 });
    return;
  }
  const event = { event: "overview_viewed", fields: { appCount: 200, renderMs: 100 } };
  const stored = http.post(
    `${APP_URL}/api/v1/usage-events`,
    JSON.stringify(event),
    asOwner(session, "write"),
  );
  check(stored, { "the event is stored": ({ status }) => status === 204 });
}
