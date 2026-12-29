import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { createMetrics } from "@/platform/metrics";
import { docker } from "./support/stack";

/** Only for this test, for its `promtool`. DevBoard does not start Prometheus, and no Compose file has it. */
const PROMETHEUS =
  "prom/prometheus:v3.13.2@sha256:508729e0e2d18e11fd742a5a5ca70e557b940a93948c3c95fd0123a6fd538b69";
const FOLDER = resolve(import.meta.dirname, "../../ops/prometheus");

/** Fails with the output of `promtool`, and also if the image is missing and cannot be pulled. */
const promtool = (...command: string[]) =>
  docker(
    ...["run", "--rm", "--network", "none", "--cap-drop", "ALL", "--read-only", "--tmpfs", "/tmp"],
    ...["--volume", `${FOLDER}:/rules:ro`, "--workdir", "/rules", "--entrypoint", "promtool"],
    ...[PROMETHEUS, ...command],
  );

interface Rule {
  readonly alert: string;
  readonly expr: string;
}
interface Scenario {
  readonly name: string;
  readonly promql_expr_test: readonly { readonly exp_samples?: readonly { labels: string }[] }[];
}
const read = (file: string): unknown => parse(readFileSync(resolve(FOLDER, file), "utf8"));
const rules = () =>
  (read("alerts.yaml") as { groups: { rules: Rule[] }[] }).groups.flatMap((group) => group.rules);

describe("the example alerts", () => {
  test("promtool check rules accepts the file", async () => {
    const output = await promtool("check", "rules", "--lint=all", "--lint-fatal", "alerts.yaml");
    expect(output).toContain(`SUCCESS: ${rules().length} rules found`);
  });

  test("promtool rule tests, a missing target included", async () => {
    expect(await promtool("test", "rules", "alerts.test.yaml")).toContain("SUCCESS");
    const { tests } = read("alerts.test.yaml") as { tests: Scenario[] };
    expect(tests.map(({ name }) => name)).toContain("the target is missing for 5 minutes");
  });

  test("each alert of architecture §8 is there, and fires in a scenario", () => {
    const names = rules().map(({ alert }) => alert);
    expect(names).toEqual([
      "DevBoardWorkerMissing",
      "DevBoardSyncOld",
      "DevBoardNoSync",
      "DevBoardSyncFailures",
      "DevBoardBudgetOverHalf",
      "DevBoardGithubErrors",
      "DevBoardWebNotReady",
      "DevBoardBackupOld",
    ]);
    const { tests } = read("alerts.test.yaml") as { tests: Scenario[] };
    const fired = tests
      .flatMap((scenario) => scenario.promql_expr_test)
      .flatMap(({ exp_samples = [] }) => exp_samples)
      .map(({ labels }) => /alertname="(\w+)"/.exec(labels)?.[1]);
    expect([...new Set(fired)].toSorted()).toEqual(names.toSorted());
  });

  test("each metric is one of the worker, or one of the three from outside", () => {
    const known = createMetrics()
      .registry.getMetricsAsArray()
      .map(({ name }) => name);
    const outside = ["up", "probe_success", "devboard_backup_last_success_timestamp_seconds"];
    const used = rules().flatMap(({ expr }) =>
      [...expr.matchAll(/\b([a-z]\w*)\{/g)].map(([, name = ""]) => name.replace(/_count$/, "")),
    );
    expect(used.length).toBeGreaterThanOrEqual(rules().length);
    for (const name of used) expect([...known, ...outside]).toContain(name);
  });
});
