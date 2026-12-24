import { readFileSync } from "node:fs";
import { z } from "zod";
import { unreadable } from "./source";

const ENVIRONMENTS = ["production", "test", "development"] as const;
/** Decides the security rules (architecture §8). `NODE_ENV` decides none. */
export type Environment = (typeof ENVIRONMENTS)[number];

/** `silent` is missing on purpose: security events must reach the log. */
const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace"] as const;

/** The file with the private key of the GitHub App. A `plain` key exists only in `test` and `development`. */
export interface AppKeyFile {
  readonly form: "sealed" | "plain";
  readonly path: string;
}

const MAX_PROXY_HOPS = 10;
const ENCRYPTION_KEY_BYTES = 32;
const DATABASE_PROTOCOLS = ["postgres:", "postgresql:"];
const IN_PRODUCTION = "when DEVBOARD_ENV is production, which is also the default";

// Every schema has its own fixed message, so that no message can quote a value.
const required = z.string({ error: "is missing" });

/** A missing value means `production`, so a forgotten setting gives the strict rules. */
export const environmentSchema = z
  .enum(ENVIRONMENTS, { error: `must be one of ${ENVIRONMENTS.join(", ")}` })
  .default("production");

/**
 * Node.js reads this variable itself. 0 lets every TLS connection of the process go to anybody, with the
 * tokens in it. Refused in every environment, because `development` can also use the real GitHub.
 */
export const tlsChecksSchema = z
  .string()
  .optional()
  .refine((value) => value !== "0", {
    error:
      "must not be 0, because that turns off all certificate checks; name your own authority in NODE_EXTRA_CA_CERTS instead",
  });

const numericId = required
  .regex(/^[1-9]\d*$/, { error: "must be a whole number above 0", abort: true })
  .transform(Number)
  .refine(Number.isSafeInteger, { error: "is too large" });

const databaseUrl = required.refine(
  (value) => {
    const url = URL.parse(value);
    return url !== null && DATABASE_PROTOCOLS.includes(url.protocol) && url.hostname !== "";
  },
  { error: "must be a postgres:// address with a host" },
);

const encryptionKey = required.refine(
  (value) => {
    const bytes = Buffer.from(value, "base64");
    return bytes.length === ENCRYPTION_KEY_BYTES && bytes.toString("base64") === value;
  },
  { error: `must be ${ENCRYPTION_KEY_BYTES} random bytes in base64` },
);

const PROXY_HOPS_RULE = { error: `must be a whole number from 0 to ${MAX_PROXY_HOPS}` };
const proxyHops = z
  .string()
  .regex(/^\d{1,2}$/, PROXY_HOPS_RULE)
  .transform(Number)
  .refine((hops) => hops <= MAX_PROXY_HOPS, PROXY_HOPS_RULE);

/** The origin of an address without credentials, path, query and fragment, or `undefined`. */
function parseOrigin(value: string): URL | undefined {
  const url = URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol)) return undefined;
  return url.href === `${url.origin}/` ? url : undefined;
}

/** Loopback or `*.test`. The parser has already normalised letter case and IP addresses. */
function isPrivateHost({ hostname }: URL): boolean {
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname) ||
    /^([a-z\d-]+\.)+test$/.test(hostname)
  );
}

function originSchema(isAllowed: (url: URL) => boolean, error: string) {
  return required.transform((value, context) => {
    const url = parseOrigin(value);
    if (url && isAllowed(url)) return url.origin;
    context.addIssue(error);
    return z.NEVER;
  });
}

const privateOrigin = originSchema(
  isPrivateHost,
  "must be an http or https origin on a loopback or *.test host when DEVBOARD_ENV is test or development",
);

const appUrl = (environment: Environment) =>
  environment === "production"
    ? originSchema(
        (url) => url.protocol === "https:",
        `must be an https origin without a path ${IN_PRODUCTION}`,
      )
    : privateOrigin;

/** The address of an outside service. Only the fake GitHub of a test may replace it. */
const serviceUrl = (environment: Environment, address: string) =>
  environment === "production"
    ? z.undefined({ error: `must not be set ${IN_PRODUCTION}` }).transform(() => address)
    : privateOrigin.default(address);

const isPlainKey = (content: Buffer) =>
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(content.toString("latin1"));

/**
 * Finds out whether the file holds a plain key. Everything else counts as sealed, so its reader must
 * open it with authentication, and a file that is neither is refused there.
 */
const appKeyFile = (environment: Environment) =>
  required.transform((path, context): AppKeyFile => {
    let content: Buffer;
    try {
      content = readFileSync(path);
    } catch (error) {
      context.addIssue(unreadable(error));
      return z.NEVER;
    }
    if (content.length === 0) context.addIssue("names an empty file");
    const form = isPlainKey(content) ? "plain" : "sealed";
    if (form === "plain" && environment === "production") {
      context.addIssue(`must name a sealed key ${IN_PRODUCTION}; run pnpm github:seal-key`);
    }
    return Object.freeze({ form, path });
  });

interface Variable<T> {
  readonly name: string;
  readonly schema: z.ZodType<T>;
  /** A secret also accepts the form `NAME_FILE`. */
  readonly isSecret: boolean;
}

const setting = <T>(name: string, schema: z.ZodType<T>): Variable<T> => ({
  name,
  schema,
  isSecret: false,
});
const secret = <T>(name: string, schema: z.ZodType<T>): Variable<T> => ({
  name,
  schema,
  isSecret: true,
});

/** Every variable except `DEVBOARD_ENV`, by the name of its field in the configuration. */
export const variablesFor = (environment: Environment) => ({
  appUrl: setting("APP_URL", appUrl(environment)),
  logLevel: setting(
    "LOG_LEVEL",
    z.enum(LOG_LEVELS, { error: `must be one of ${LOG_LEVELS.join(", ")}` }).default("info"),
  ),
  databaseUrl: secret("DATABASE_URL", databaseUrl),
  databaseMigrationUrl: secret("DATABASE_MIGRATION_URL", databaseUrl),
  ownerGithubId: setting("OWNER_GITHUB_ID", numericId),
  githubAppId: setting("GITHUB_APP_ID", numericId),
  githubAppSlug: setting(
    "GITHUB_APP_SLUG",
    required.regex(/^[\w-]+$/, { error: "must hold only letters, digits, - and _" }),
  ),
  githubClientId: setting(
    "GITHUB_CLIENT_ID",
    required.regex(/^[\w.-]+$/, { error: "must hold only letters, digits, dots, - and _" }),
  ),
  githubClientSecret: secret("GITHUB_CLIENT_SECRET", required),
  githubWebhookSecret: secret("GITHUB_WEBHOOK_SECRET", z.string().optional()),
  // The value is a path and not the key, so there is no second `_FILE` form.
  appKey: setting("GITHUB_APP_KEY_SEALED_FILE", appKeyFile(environment)),
  encryptionKey: secret("APP_ENCRYPTION_KEY", encryptionKey),
  // 0 trusts no forwarded address.
  trustedProxyHops: setting("TRUSTED_PROXY_HOPS", proxyHops.default(0)),
  githubApiUrl: setting("GITHUB_API_URL", serviceUrl(environment, "https://api.github.com")),
  githubWebUrl: setting("GITHUB_WEB_URL", serviceUrl(environment, "https://github.com")),
  npmRegistryUrl: setting(
    "NPM_REGISTRY_URL",
    serviceUrl(environment, "https://registry.npmjs.org"),
  ),
  pypiUrl: setting("PYPI_URL", serviceUrl(environment, "https://pypi.org")),
});

type Variables = ReturnType<typeof variablesFor>;
export type FieldName = keyof Variables;
/** The type of each field after validation. */
export type FieldValues = {
  readonly [K in FieldName]: Variables[K] extends Variable<infer T> ? T : never;
};
