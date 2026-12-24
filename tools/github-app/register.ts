/**
 * `pnpm github:register <new folder>`: the owner of an installation makes a private GitHub App with
 * GitHub's manifest flow, and its secrets go into a new folder (ADR-0002).
 *
 * GitHub shows the private key once. So everything that can fail on this computer is tried before
 * GitHub is asked, and a later failure says how to remove the App again.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest
 * - https://docs.github.com/en/rest/apps/apps#create-a-github-app-from-a-manifest
 */
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { loadEnvFile } from "node:process";
import { parseEnv } from "node:util";
import { z } from "zod";
import { ConfigError, getConfig, type Config } from "@/platform/config";
import { createOutboundFetch, OutboundError } from "@/platform/http/outbound";
import { createSealedAppKey, parseAppKey } from "@/platform/seal";
import { APP_PERMISSIONS, createManifest } from "./app-manifest";
import { startListener, type Arrival } from "./register-listener";

const MINUTE = 60_000;
/** GitHub's own limit for the whole flow is one hour. */
const TIME_LIMIT_MINUTES = 30;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const KEY_FILE = "github-app.key.sealed";
const CLIENT_SECRET_FILE = "github-client-secret";
const WEBHOOK_SECRET_FILE = "github-webhook-secret";
const FOLDER_MODE = 0o700;
const FILE_MODE = 0o600;
const OTHER_ACCOUNTS = 0o077;
const KEY_BITS = 2_048;

/** Every setting that names an App. One that is set means that DevBoard has an App already. */
const APP_SETTINGS = [
  "GITHUB_APP_ID",
  "GITHUB_APP_SLUG",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_CLIENT_SECRET_FILE",
  "GITHUB_WEBHOOK_SECRET",
  "GITHUB_WEBHOOK_SECRET_FILE",
  "GITHUB_APP_KEY_SEALED_FILE",
];

const USAGE = `Usage: pnpm github:register <new folder>

Registers your own private GitHub App and saves its secrets in a new folder that only your account
can open. The folder must be outside DevBoard, so that no secret gets into Git. Example:
  pnpm github:register ../devboard-github-app`;

type Settings = Config<"github-setup">;

/** Its message is written here, so it holds no key, secret or code. */
class CommandError extends Error {}

const errorCode = (error: unknown): unknown => (error as NodeJS.ErrnoException).code;

/** Runs a step on a file. Reports only the error code of the system. */
function onFile<T>(problem: string, step: () => T): T {
  try {
    return step();
  } catch (error) {
    const code = errorCode(error);
    throw typeof code === "string" ? new CommandError(`${problem} (${code}).`) : error;
  }
}

// --- Before GitHub is asked ----------------------------------------------------------------------

/** The settings, and the account that `.env` names as the owner. */
function readSettings(): { settings: Settings; ownerId: string | undefined } {
  const file = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
  const taken = APP_SETTINGS.filter((name) => file[name]);
  if (taken.length > 0) {
    throw new CommandError(
      `.env already names a GitHub App: ${taken.join(", ")}.

Nothing was changed. To keep that App, you need no new one. To replace it, first empty these names in
.env, run the command again, and delete the old App at GitHub when the new one works.`,
    );
  }
  // For development, like db/migrate.ts. A variable that is already set wins.
  if (existsSync(".env")) loadEnvFile(".env");
  return { settings: getConfig("github-setup"), ownerId: file.OWNER_GITHUB_ID };
}

/** Makes the folder. A new one cannot hold a key that would be replaced. */
function createFolder(name: string): string {
  const path = resolve(name);
  const parent = onFile("The folder above the new one cannot be opened", () =>
    realpathSync(dirname(path)),
  );
  const folder = join(parent, basename(path));
  if (`${folder}${sep}`.startsWith(`${realpathSync(".")}${sep}`)) {
    throw new CommandError(
      "Choose a folder outside DevBoard, for example ../devboard-github-app, so that no secret gets into Git.",
    );
  }
  if (/['\p{Cc}]/u.test(folder)) {
    throw new CommandError(
      "Choose a folder whose path has no quotation mark or control character, because .env cannot hold it.",
    );
  }
  onFile("The new folder cannot be made. EEXIST means that it exists: choose a new name", () =>
    mkdirSync(folder, { mode: FOLDER_MODE }),
  );
  return folder;
}

/** Seals a throwaway key, so that a wrong disk or setting shows before the App exists. */
function tryFolder(folder: string, { encryptionKey }: Settings): void {
  const path = join(folder, KEY_FILE);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: KEY_BITS });
  onFile("No key can be sealed in the new folder. Choose another place", () =>
    createSealedAppKey(path, privateKey, encryptionKey),
  );
  if ((statSync(path).mode & OTHER_ACCOUNTS) !== 0) {
    throw new CommandError(
      "This disk lets other accounts read the files. Choose a folder on a disk with Unix permissions.",
    );
  }
  rmSync(path);
}

/** This run made the folder, so nothing in it is older. A failure here must not hide the first one. */
function removeFolder(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch (error) {
    const code = String(errorCode(error));
    process.stderr.write(
      `Delete the folder ${folder} yourself. It cannot be removed (${code}).\n\n`,
    );
  }
}

// --- GitHub --------------------------------------------------------------------------------------

/** `platform/config` refuses white space around a secret, so an App with one would never start. */
const secret = z.string().regex(/^[\x21-\x7e]+$/);
const newAppSchema = z.object({
  id: z.int().positive(),
  slug: z.string().regex(/^[\w-]+$/),
  owner: z.object({ id: z.int().positive() }),
  client_id: z.string().regex(/^[\w.-]+$/),
  client_secret: secret,
  // GitHub documents that it can be null.
  webhook_secret: secret.nullable(),
  pem: z.string().transform((pem, context): KeyObject => {
    const key = parseAppKey(pem);
    if (key) return key;
    context.addIssue("no key");
    return z.NEVER;
  }),
  permissions: z.record(z.string(), z.string()),
});
type NewApp = z.infer<typeof newAppSchema>;

const cleanUp = (webUrl: string, slug?: string) => {
  const list = `${webUrl}/settings/apps`;
  const [state, first] =
    slug === undefined
      ? [
          "If you chose Create GitHub App, the App exists there already.",
          `Open ${list}. If the new App is there, open it.`,
        ]
      : [`The App "${slug}" exists at GitHub.`, `Open ${list}/${slug}.`];
  return `${state} DevBoard has saved nothing of it, and GitHub shows its key only once.

Next:
1. ${first}
2. Under Advanced, choose Delete GitHub App. Nothing uses the App yet.
3. Run this command again. You can use the same folder name.`;
};

/** Changes the code into the App. GitHub needs no other credential for it. */
async function fetchApp(code: string, settings: Settings, signal: AbortSignal): Promise<NewApp> {
  const { githubApiUrl, githubWebUrl } = settings;
  const fail = (problem: string, slug?: string) =>
    new CommandError(`${problem}\n\n${cleanUp(githubWebUrl, slug)}`);

  let response: Response;
  try {
    response = await createOutboundFetch(settings)(
      `${githubApiUrl}/app-manifests/${code}/conversions`,
      {
        method: "POST",
        headers: { accept: "application/vnd.github+json", "user-agent": "DevBoard" },
        signal,
      },
    );
  } catch (error) {
    // Everything else is the reason of the signal.
    throw error instanceof OutboundError ? fail(`GitHub gave no answer (${error.code}).`) : error;
  }
  if (response.status !== 201) {
    throw fail(`GitHub refused to hand over the App (status ${response.status}).`);
  }
  const body: unknown = await response.json().catch(() => undefined);
  // The issues of the schema can quote the answer, so they are dropped.
  const { data: app } = newAppSchema.safeParse(body);
  if (!app) throw fail("This is not the answer that GitHub documents for a new App.");

  const wanted = Object.entries(APP_PERMISSIONS);
  const isReadOnly =
    Object.keys(app.permissions).length === wanted.length &&
    wanted.every(([name, level]) => app.permissions[name] === level);
  if (!isReadOnly) {
    throw fail(
      "The new App does not have exactly the four read permissions of DevBoard.",
      app.slug,
    );
  }
  return app;
}

// --- Afterwards ----------------------------------------------------------------------------------

/** The lines for `.env`. No value is a secret. */
function save(folder: string, app: NewApp, { encryptionKey, githubWebUrl }: Settings) {
  const pathOf = (name: string) => join(folder, name);
  const secrets = [
    ["GITHUB_CLIENT_SECRET_FILE", pathOf(CLIENT_SECRET_FILE), app.client_secret],
    ["GITHUB_WEBHOOK_SECRET_FILE", pathOf(WEBHOOK_SECRET_FILE), app.webhook_secret],
  ].flatMap(([name = "", path = "", value]) =>
    value ? [{ name, path: String(path), value }] : [],
  );
  try {
    createSealedAppKey(pathOf(KEY_FILE), app.pem, encryptionKey);
    for (const { path, value } of secrets) {
      writeFileSync(path, value, { flag: "wx", mode: FILE_MODE, flush: true });
    }
  } catch (error) {
    const reason = error instanceof ConfigError ? error.message : String(errorCode(error));
    throw new CommandError(
      `The secrets of the App cannot be saved (${reason}).\n\n${cleanUp(githubWebUrl, app.slug)}`,
    );
  }
  return [
    ["OWNER_GITHUB_ID", String(app.owner.id)],
    ["GITHUB_APP_ID", String(app.id)],
    ["GITHUB_APP_SLUG", app.slug],
    ["GITHUB_CLIENT_ID", app.client_id],
    ...secrets.map(({ name, path }) => [name, quote(path)]),
    ["GITHUB_APP_KEY_SEALED_FILE", quote(pathOf(KEY_FILE))],
  ].map(([name, value]) => `${name}=${value}`);
}

const quote = (path: string) => (/^[\w./@+,:-]+$/.test(path) ? path : `'${path}'`);

const OTHER_OWNER = `
Attention: another GitHub account than the one in .env made this App. DevBoard works only if both are
the same. Take over the new OWNER_GITHUB_ID below, or delete the App and run this command again with
the right account.
`;

const nextSteps = (lines: readonly string[], webUrl: string, slug: string, isOtherOwner: boolean) =>
  `Your GitHub App is registered. Its key is sealed, and only your account can read the new files.
${isOtherOwner ? OTHER_OWNER : ""}
Next:
1. Put these lines into .env, in place of the empty ones. The secrets themselves are in the files.

${lines.join("\n")}

   With Docker Compose, the user 1000 must be able to read the files. .env.example says more.
2. Start DevBoard and sign in. It then leads you to install the App, for the repositories you choose.
3. Keep APP_ENCRYPTION_KEY apart from the new folder, also in backups.

GitHub does not show the key and the secrets again. If you lose the files, make new ones at
${webUrl}/settings/apps/${slug} and seal the new key with pnpm github:seal-key.
`;

const invitation = (address: string) => {
  const { port } = new URL(address);
  return `Open this address in a browser on this computer:

  ${address}

Sign in to GitHub with the account that will own DevBoard, and choose Create GitHub App. The address
works for one browser and for ${TIME_LIMIT_MINUTES} minutes. Ctrl+C stops.

If this computer is a server, first run this on your own computer, and open the address there:
  ssh -L ${port}:127.0.0.1:${port} <your server>

`;
};

// --- The command ---------------------------------------------------------------------------------

/** Waits for the browser, and tells it the result. */
async function registerApp(folder: string, settings: Settings, signal: AbortSignal) {
  const { appUrl, githubWebUrl: webUrl } = settings;
  const manifestFor = (redirectUrl: string) => createManifest(appUrl, redirectUrl);
  const listener = await startListener({ webUrl, manifestFor, signal });
  let arrival: Arrival | undefined;
  let isSaved = false;
  try {
    process.stdout.write(invitation(listener.address));
    arrival = await listener.arrival;
    const app = await fetchApp(arrival.code, settings, signal);
    const lines = save(folder, app, settings);
    isSaved = true;
    return { app, lines };
  } finally {
    await arrival?.answer(isSaved);
    await listener.close();
  }
}

/** Aborts when the time is over or the user stops the command. */
function createStop(webUrl: string) {
  const controller = new AbortController();
  const stop = (reason: string) =>
    controller.abort(new CommandError(`${reason}\n\n${cleanUp(webUrl)}`));
  const onSignal = () => stop("Stopped.");
  const timer = setTimeout(
    () => stop(`Nobody finished the registration within ${TIME_LIMIT_MINUTES} minutes.`),
    TIME_LIMIT_MINUTES * MINUTE,
  );
  for (const name of SIGNALS) process.once(name, onSignal);
  return {
    signal: controller.signal,
    release() {
      clearTimeout(timer);
      for (const name of SIGNALS) process.off(name, onSignal);
    },
  };
}

async function register([name, ...others]: string[]): Promise<string> {
  if (!name || others.length > 0) throw new CommandError(USAGE);
  const { settings, ownerId } = readSettings();
  const folder = createFolder(name);
  const stop = createStop(settings.githubWebUrl);
  let isDone = false;
  try {
    tryFolder(folder, settings);
    const { app, lines } = await registerApp(folder, settings, stop.signal);
    isDone = true;
    const isOtherOwner = Boolean(ownerId) && ownerId !== String(app.owner.id);
    return nextSteps(lines, settings.githubWebUrl, app.slug, isOtherOwner);
  } finally {
    stop.release();
    if (!isDone) removeFolder(folder);
  }
}

const CONFIG_HINT = `Correct these settings in .env, where .env.example explains them, and run the command again.
A new APP_ENCRYPTION_KEY: openssl rand -base64 32`;

function explain(error: unknown): string {
  if (error instanceof ConfigError) return `${error.message}\n\n${CONFIG_HINT}`;
  return error instanceof CommandError ? error.message : "Failed for an unexpected reason.";
}

try {
  process.stdout.write(await register(process.argv.slice(2)));
} catch (error) {
  process.stderr.write(`${explain(error)}\n`);
  process.exitCode = 1;
}
