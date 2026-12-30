import { isDeepStrictEqual } from "node:util";
import { parse } from "yaml";

/*
 * What a workflow may consist of. Everything is compared as a whole, so nothing can stand beside a known
 * part: no other shell, condition, variable or container, and no further command or argument on a line. A
 * new form has to be added here first, where a review sees it.
 */

type Values = Readonly<Record<string, unknown>>;

const WORKFLOW_KEYS = ["name", "on", "permissions", "concurrency", "defaults", "jobs"];
const DEFAULTS = { run: { shell: "bash" } };
const JOB_KEYS = ["if", "needs", "runs-on", "timeout-minutes", "env", "steps"];
/** Of a whole job. The version and the checksum are those of one release of gitleaks. */
const JOB_VARIABLES: readonly Values[] = [
  { DEVBOARD_TEST_BROWSERS: "container" },
  {
    GITLEAKS_VERSION: "8.30.1",
    GITLEAKS_SHA256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
  },
];

const checkout = { "persist-credentials": false };
const setupNode = { "node-version-file": ".nvmrc" };
/** The inputs of each action, at the one commit that was reviewed. An update changes it here as well. */
const ACTIONS: Readonly<Record<string, readonly (Values | undefined)[]>> = {
  "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1": [
    checkout,
    { ...checkout, "fetch-depth": 0 },
  ],
  "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115": [undefined],
  "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce": [
    { ...setupNode, cache: "pnpm" },
    { ...setupNode, "package-manager-cache": false },
  ],
  "actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0": [{ "python-version": "3.12" }],
};
const UPLOAD_ACTION = "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9";
const UPLOAD = {
  if: "${{ failure() }}",
  with: {
    name: "browser-reports",
    path: "test-results/*/report/\n!test-results/*/report/**/*.zip\n",
    "if-no-files-found": "ignore",
    "retention-days": 3,
  },
};

const INSTALL_GITLEAKS = `
archive="\${RUNNER_TEMP}/gitleaks.tar.gz"
curl --fail --silent --show-error --location --retry 3 --output "\${archive}" \\
  "https://github.com/gitleaks/gitleaks/releases/download/v\${GITLEAKS_VERSION}/gitleaks_\${GITLEAKS_VERSION}_linux_x64.tar.gz"
echo "\${GITLEAKS_SHA256}  \${archive}" | sha256sum --check
mkdir "\${RUNNER_TEMP}/gitleaks"
tar --extract --gzip --file "\${archive}" --directory "\${RUNNER_TEMP}/gitleaks" gitleaks
echo "\${RUNNER_TEMP}/gitleaks" >> "\${GITHUB_PATH}"
`.trimStart();
const SUM_UP = `
jq --raw-output 'to_entries[] | "\\(.key): \\(.value.result)"' <<< "\${NEEDS}"
jq --exit-status 'length > 0 and all(.result == "success")' <<< "\${NEEDS}"
`.trimStart();
const SUM_UP_VARIABLES = { NEEDS: "${{ toJSON(needs) }}" };
/** Beside the commands of constitution §2. */
const COMMANDS = [
  "python -m pip install --require-hashes --only-binary :all: -r tools/requirements-ci.txt",
  "gitleaks detect --no-banner --redact",
  INSTALL_GITLEAKS,
];
/** Runs a step also after a failure. No other condition is known, since it could skip the step. */
const ALSO_AFTER_A_FAILURE = "${{ !cancelled() }}";

const isOneOf = (value: unknown, known: readonly unknown[]) =>
  known.some((one) => isDeepStrictEqual(value, one));

function isKnownStep(named: Values, commands: readonly string[]): boolean {
  const step = Object.fromEntries(Object.entries(named).filter(([key]) => key !== "name"));
  if (typeof step.uses === "string") {
    const { uses, ...rest } = step;
    if (uses === UPLOAD_ACTION) return isDeepStrictEqual(rest, UPLOAD);
    const inputs = Object.hasOwn(ACTIONS, uses) ? (ACTIONS[uses] ?? []) : [];
    return isOneOf(
      rest,
      inputs.map((one) => (one ? { with: one } : {})),
    );
  }
  const { run } = step;
  if (run === SUM_UP) return isDeepStrictEqual(step, { run, env: SUM_UP_VARIABLES });
  const isKnownCommand = typeof run === "string" && commands.includes(run);
  return isKnownCommand && isOneOf(step, [{ run }, { run, if: ALSO_AFTER_A_FAILURE }]);
}

/**
 * The parts of a workflow that have no known form. `checks` are the commands of constitution §2, in which
 * `<milestone>` stands for a number.
 */
export function unknownForms(text: string, checks: readonly string[]): string[] {
  const { jobs, ...workflow } = parse(text) as Values & { jobs: Record<string, Values> };
  const isMilestone = /\bM\d+$/;
  const commands = [...checks, ...COMMANDS];
  const unknownKeys = (where: string, values: Values, known: readonly string[]) =>
    Object.keys(values)
      .filter((key) => !known.includes(key))
      .map((key) => `${where}: ${key}`);

  return [
    ...unknownKeys("workflow", workflow, WORKFLOW_KEYS),
    ...(isDeepStrictEqual(workflow.defaults, DEFAULTS) ? [] : ["workflow: defaults"]),
    ...Object.entries(jobs).flatMap(([name, job]) => [
      ...unknownKeys(name, job, JOB_KEYS),
      ...(isOneOf(job.env, [undefined, ...JOB_VARIABLES]) ? [] : [`${name}: env`]),
      ...(job.steps as Values[])
        .filter((step) => {
          const run =
            typeof step.run === "string" ? step.run.replace(isMilestone, "<milestone>") : undefined;
          return !isKnownStep(run === undefined ? step : { ...step, run }, commands);
        })
        .map((step) => `${name}: ${JSON.stringify(step)}`),
    ]),
  ];
}
