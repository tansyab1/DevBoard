import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";

const ROOT = join(import.meta.dirname, "..", "..");
const WORKFLOW_DIR = ".github/workflows";
const MAX_JOB_MINUTES = 60;

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  "continue-on-error"?: unknown;
}

interface Job {
  if?: string;
  permissions?: unknown;
  steps: Step[];
  "timeout-minutes"?: number;
  "continue-on-error"?: unknown;
}

interface Workflow {
  on: Record<string, unknown>;
  permissions?: unknown;
  concurrency?: { group?: string };
  jobs: Record<string, Job>;
}

interface DependabotUpdate {
  "package-ecosystem": string;
  directory: string;
  schedule: { interval: string };
}

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const readWorkflow = (file: string) => parse(read(`${WORKFLOW_DIR}/${file}`)) as Workflow;

/** Every workflow in the folder, so that a file added later is checked as well. */
const workflowFiles = () =>
  existsSync(join(ROOT, WORKFLOW_DIR))
    ? readdirSync(join(ROOT, WORKFLOW_DIR)).filter((file) => /\.ya?ml$/.test(file))
    : [];

const jobsOf = (workflow: Workflow) => Object.values(workflow.jobs);
const stepsOf = (workflow: Workflow) => jobsOf(workflow).flatMap((job) => job.steps);
const commandsOf = (job: Job | undefined) =>
  (job?.steps ?? []).flatMap((step) => step.run?.split("\n") ?? []).map((line) => line.trim());

/** Actions that are not pinned to a full commit. Reads the text, so nested uses count too. */
function unpinnedActions(text: string): string[] {
  return [...text.matchAll(/^\s*(?:-\s+)?["']?uses["']?:\s*["']?([^\s"'#]+)/gm)]
    .map((match) => match[1] ?? "")
    .filter((action) => !action.startsWith("./") && !/@[0-9a-f]{40}$/.test(action));
}

const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;

test("the CI and the weekly audit workflow exist", () => {
  expect(workflowFiles()).toEqual(expect.arrayContaining(["ci.yml", "weekly-audit.yml"]));
});

describe("unpinned actions", () => {
  const SHA = "a".repeat(40);

  test.each(["actions/checkout@v7", "actions/checkout@main", `actions/checkout@${"a".repeat(39)}`])(
    "%s is found",
    (action) => {
      expect(unpinnedActions(`steps:\n  - uses: ${action}\n`)).toEqual([action]);
    },
  );

  test("an action behind a step name is found", () => {
    expect(unpinnedActions('  - name: Scan\n    uses: "a/b@v1" # v1\n')).toEqual(["a/b@v1"]);
  });

  test("a full commit and a local action are accepted", () => {
    expect(unpinnedActions(`- uses: a/b@${SHA} # v1.0.0\n- uses: ./.github/actions/x\n`)).toEqual(
      [],
    );
  });
});

describe.each(["ci.yml", "weekly-audit.yml"])("%s", (file) => {
  test("every action is pinned to a 40-character SHA", () => {
    expect(unpinnedActions(read(`${WORKFLOW_DIR}/${file}`))).toEqual([]);
  });

  test("every pinned action names its version in a comment", () => {
    const uses = read(`${WORKFLOW_DIR}/${file}`).match(/uses: .+/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter((line) => !/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line))).toEqual([]);
  });

  test("permissions default to contents: read", () => {
    const workflow = readWorkflow(file);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(jobsOf(workflow).filter((job) => job.permissions !== undefined)).toEqual([]);
  });

  test("no trigger runs code of a pull request with rights", () => {
    const triggers = Object.keys(readWorkflow(file).on);
    expect(triggers).not.toContain("pull_request_target");
    expect(triggers).not.toContain("workflow_run");
  });

  test("no shell command contains an expression", () => {
    const commands = stepsOf(readWorkflow(file)).flatMap((step) => step.run ?? []);
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((command) => command.includes("${{"))).toEqual([]);
  });

  test("no secret is used, and the checkout keeps no token", () => {
    expect(read(`${WORKFLOW_DIR}/${file}`)).not.toMatch(/\bsecrets\b|github\.token/);
    const checkouts = stepsOf(readWorkflow(file)).filter((step) =>
      step.uses?.startsWith("actions/checkout@"),
    );
    expect(checkouts.length).toBeGreaterThan(0);
    expect(checkouts.every((step) => step.with?.["persist-credentials"] === false)).toBe(true);
  });

  test("every job has a time limit, and older runs are grouped", () => {
    const workflow = readWorkflow(file);
    expect(workflow.concurrency?.group).toContain("${{ github.ref }}");
    for (const job of jobsOf(workflow)) {
      expect(job["timeout-minutes"]).toBeGreaterThan(0);
      expect(job["timeout-minutes"]).toBeLessThanOrEqual(MAX_JOB_MINUTES);
    }
  });

  test("Node version equals .nvmrc", () => {
    const setups = stepsOf(readWorkflow(file)).filter((step) =>
      step.uses?.startsWith("actions/setup-node@"),
    );
    expect(setups.length).toBeGreaterThan(0);
    for (const step of setups) {
      expect(step.with?.["node-version-file"]).toBe(".nvmrc");
      expect(step.with).not.toHaveProperty("node-version");
    }
  });

  test("no failure is ignored", () => {
    const workflow = readWorkflow(file);
    const parts = [...jobsOf(workflow), ...stepsOf(workflow)];
    expect(parts.filter((part) => part["continue-on-error"] !== undefined)).toEqual([]);
    expect(stepsOf(workflow).filter((step) => /\|\|/.test(step.run ?? ""))).toEqual([]);
  });

  test("every script it runs exists, and so does the file behind it", () => {
    const names = jobsOf(readWorkflow(file))
      .flatMap(commandsOf)
      .flatMap((line) =>
        [...line.matchAll(/\bpnpm ([a-z][\w:-]*)/g)].map((match) => match[1] ?? ""),
      )
      .filter((name) => !["install", "audit"].includes(name));
    for (const name of names) {
      const body = scripts[name] ?? "";
      expect(body, name).not.toBe("");
      const tool = /^node (\S+)/.exec(body)?.[1];
      if (tool) expect(existsSync(join(ROOT, tool)), `${name}: ${tool}`).toBe(true);
    }
  });
});

describe("Pull request checks", () => {
  const ci = () => readWorkflow("ci.yml");

  test("jobs quality and security exist", () => {
    expect(Object.keys(ci().jobs)).toEqual(expect.arrayContaining(["quality", "security"]));
  });

  test("they run on every pull request and on main", () => {
    expect(ci().on).toEqual({ pull_request: null, push: { branches: ["main"] } });
    expect(ci().jobs.quality?.if).toBeUndefined();
    expect(ci().jobs.security?.if).toBeUndefined();
  });

  test("quality runs the checks that constitution §2 requires from now on", () => {
    const commands = commandsOf(ci().jobs.quality);
    const expected = [
      "pnpm install --frozen-lockfile",
      "pnpm check",
      "pnpm tokens:check",
      "pnpm test:coverage",
      "pnpm coverage:diff",
      "pnpm build",
    ];
    expect(commands.filter((command) => expected.includes(command))).toEqual(expected);
  });

  test("a pull request below 80% diff coverage fails: the comparison has the whole history", () => {
    expect(scripts["coverage:diff"]).toContain("--fail-under=80");
    const checkout = ci().jobs.quality?.steps.find((step) => step.uses?.includes("checkout"));
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
  });

  test("a secret fails: gitleaks reads the whole history and hides what it finds", () => {
    const job = ci().jobs.security;
    const checkout = job?.steps.find((step) => step.uses?.includes("checkout"));
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
    expect(commandsOf(job)).toContain("gitleaks detect --no-banner --redact");
  });

  test("the gitleaks download is checked against a pinned checksum", () => {
    const step = ci().jobs.security?.steps.find((one) => one.run?.includes("curl"));
    expect(step?.run).toContain("sha256sum --check");
    expect(read(`${WORKFLOW_DIR}/ci.yml`)).toMatch(/GITLEAKS_SHA256: [0-9a-f]{64}\n/);
  });

  test("a high-severity package fails, in a pull request and each week", () => {
    const audit = "pnpm audit --audit-level high";
    expect(commandsOf(ci().jobs.security)).toContain(audit);
    const weekly = readWorkflow("weekly-audit.yml");
    expect(jobsOf(weekly).flatMap(commandsOf)).toContain(audit);
    const [entry] = weekly.on.schedule as { cron: string }[];
    expect(entry?.cron).toMatch(/^\d+ \d+ \* \* [0-6]$/);
  });
});

describe("Python tools of CI", () => {
  const requirements = () =>
    read("tools/requirements-ci.txt")
      .replaceAll("\\\n", " ")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));

  test("diff-cover and all it needs are pinned by version and hash", () => {
    expect(requirements().some((line) => line.startsWith("diff-cover=="))).toBe(true);
    const loose = requirements().filter(
      (line) => !/^[\w.-]+==[\w.]+ .*--hash=sha256:[0-9a-f]{64}/.test(line),
    );
    expect(loose).toEqual([]);
  });

  test("the install refuses a package without a hash", () => {
    expect(commandsOf(readWorkflow("ci.yml").jobs.quality)).toContain(
      "python -m pip install --require-hashes --only-binary :all: -r tools/requirements-ci.txt",
    );
  });
});

test("Dependabot proposes updates of packages, actions and Python tools each week", () => {
  const config = parse(read(".github/dependabot.yml")) as { updates: DependabotUpdate[] };
  expect(config.updates.map((one) => [one["package-ecosystem"], one.directory])).toEqual([
    ["npm", "/"],
    ["github-actions", "/"],
    ["pip", "/tools"],
  ]);
  expect(config.updates.every((one) => one.schedule.interval === "weekly")).toBe(true);
});
