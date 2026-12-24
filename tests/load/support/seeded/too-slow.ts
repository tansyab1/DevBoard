import http from "k6/http";
import { expectedLoad, limitsFor } from "../limits.mjs";

/*
 * Part of `pnpm test:load --prove`: this load test must fail, and only because its answers are slow. The
 * fake npm registry holds each one back for longer than a read may take.
 */
export const options = { scenarios: expectedLoad("5s"), thresholds: limitsFor("read") };

const CONTROL = "http://localhost:4012";
const REGISTRY = "http://localhost:4013";

export function setup() {
  const slow = { type: "slow", minMs: 350, maxMs: 400 };
  const answer = http.post(
    `${CONTROL}/addFailures`,
    JSON.stringify({ match: { service: "npm" }, effects: slow }),
    { headers: { "Content-Type": "application/json" } },
  );
  if (answer.status !== 200) throw new Error(`The fake refuses the rule: ${answer.status}`);
}

export default function askSlowly() {
  http.get(`${REGISTRY}/no-such-package`, {
    tags: { kind: "read" },
    responseCallback: http.expectedStatuses(404),
  });
}
