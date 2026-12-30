import "server-only";
import { readSecret, readVariable, type Env, type Problem } from "./source";
import {
  environmentSchema,
  tlsChecksSchema,
  variablesFor,
  type Environment,
  type FieldName,
  type FieldValues,
} from "./variables";

export type { Environment, Problem };
export type { AppKeyFile } from "./variables";

const SERVICE_URLS = ["githubApiUrl", "githubWebUrl", "npmRegistryUrl", "pypiUrl"] as const;
const SHARED = [
  "appUrl",
  "logLevel",
  "databaseUrl",
  "ownerGithubId",
  "githubAppId",
  "githubAppSlug",
  "githubClientId",
  ...SERVICE_URLS,
] as const;

/** What each process may read (architecture §8). A process never sees the name of another field. */
const PROCESS_FIELDS = {
  web: [...SHARED, "githubClientSecret", "githubWebhookSecret", "trustedProxyHops"],
  worker: [...SHARED, "appKey", "encryptionKey"],
  migrate: ["databaseMigrationUrl"],
  /** The scripts `github:seal-key` and `github:register`. */
  "github-setup": ["appUrl", "encryptionKey", "githubApiUrl", "githubWebUrl"],
} as const satisfies Record<string, readonly FieldName[]>;

export type ProcessName = keyof typeof PROCESS_FIELDS;

/** The checked configuration of one process. Read-only. */
export type Config<P extends ProcessName> = {
  readonly environment: Environment;
} & Readonly<Pick<FieldValues, (typeof PROCESS_FIELDS)[P][number]>>;

/** The configuration is wrong. Names every wrong variable, and never holds a value or a path. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";

  constructor(
    processName: ProcessName,
    readonly problems: readonly Problem[],
  ) {
    const lines = problems.map(({ variable, reason }) => `- ${variable} ${reason}`);
    super([`Wrong configuration of ${processName}:`, ...lines].join("\n"));
  }
}

/** Checks `env` for one process and returns a new object. Throws `ConfigError`. */
export function readConfig<P extends ProcessName>(processName: P, env: Env): Config<P> {
  const problems: Problem[] = [];

  function check<T>(name: string, schema: Schema<T>, read = readVariable): T | undefined {
    const raw = read(env, name);
    if ("problem" in raw) {
      problems.push(raw.problem);
      return undefined;
    }
    const result = schema.safeParse(raw.value);
    if (result.success) return result.data;
    problems.push({
      variable: name,
      reason: result.error.issues.map((issue) => issue.message).join("; "),
    });
    return undefined;
  }

  // The other variables are still checked after a wrong DEVBOARD_ENV, with the strict rules.
  const environment = check("DEVBOARD_ENV", environmentSchema) ?? "production";
  check("NODE_TLS_REJECT_UNAUTHORIZED", tlsChecksSchema);
  const variables = variablesFor(environment);
  const fields = PROCESS_FIELDS[processName].map((field) => {
    const { name, schema, isSecret } = variables[field];
    return [field, check<unknown>(name, schema, isSecret ? readSecret : readVariable)];
  });
  if (problems.length > 0) throw new ConfigError(processName, problems);

  // The loop has checked each field of this process with the schema that gives the field its type.
  return Object.freeze({ environment, ...Object.fromEntries(fields) }) as Config<P>;
}

interface Schema<T> {
  safeParse(
    value: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: readonly { message: string }[] } };
}

const cache = new Map<ProcessName, unknown>();

/** The configuration of this process from `process.env`. Read at the first call and then kept. */
export function getConfig<P extends ProcessName>(processName: P): Config<P> {
  const config = cache.get(processName) ?? readConfig(processName, process.env);
  cache.set(processName, config);
  return config as Config<P>;
}
