/**
 * How the fake is started: its options, the same as environment variables, and the names under
 * which its control port answers.
 */
import { z } from "zod";

import type { AppRegistration } from "./auth";
import type { Service } from "./failures";

export const LOOPBACK = "127.0.0.1";
const PORTS = { api: 4010, web: 4011, control: 4012, npm: 4013, pypi: 4014 };
const LOOPBACK_NAMES = ["localhost", LOOPBACK, "[::1]"];

export interface FakeGithubOptions {
  readonly host?: string;
  /** More names under which the control port answers, for example that of a Compose service. */
  readonly controlHosts?: readonly string[];
  /** 0, the default, takes a free port. */
  readonly ports?: Partial<Record<Service | "control", number>>;
  /** The address of the web pages as a browser sees it, for example behind a container. */
  readonly webUrl?: string;
  /** Keeps the App key between starts. The file is made if it is missing. */
  readonly appKeyFile?: string;
  readonly app?: Partial<Pick<AppRegistration, "callbackUrls" | "setupUrl">>;
}

/** The names of this machine, the address that the fake listens on, and the names that are set. */
export const controlNames = (host: string, more: readonly string[]): ReadonlySet<string> =>
  new Set([...LOOPBACK_NAMES, host, ...more].map((name) => name.toLowerCase()));

/** The name in a `Host` header, without its port. */
export const hostName = (host: string | undefined): string | undefined =>
  /^(\[[\da-f:.]+\]|[\w.-]+)(?::\d+)?$/i.exec(host ?? "")?.[1]?.toLowerCase();

const portSetting = (standard: number) =>
  z.coerce.number().int().min(0).max(65_535).default(standard);
const settingsSchema = z.object({
  DEVBOARD_ENV: z
    .string()
    .refine((value) => value !== "production", "The fake GitHub does not run in production")
    .optional(),
  FAKE_GITHUB_HOST: z.string().min(1).default(LOOPBACK),
  FAKE_GITHUB_API_PORT: portSetting(PORTS.api),
  FAKE_GITHUB_WEB_PORT: portSetting(PORTS.web),
  FAKE_GITHUB_CONTROL_PORT: portSetting(PORTS.control),
  FAKE_GITHUB_NPM_PORT: portSetting(PORTS.npm),
  FAKE_GITHUB_PYPI_PORT: portSetting(PORTS.pypi),
  /** Names with commas between them, and no pattern: a wildcard would undo the check. */
  FAKE_GITHUB_CONTROL_HOSTS: z
    .string()
    .transform((names) => names.split(",").map((name) => name.trim().toLowerCase()))
    .pipe(z.array(z.string().regex(/^[a-z\d](?:[a-z\d.-]*[a-z\d])?$/)))
    .optional(),
  FAKE_GITHUB_WEB_URL: z.url().optional(),
  /** `APP_URL` of the DevBoard that signs in here. */
  FAKE_GITHUB_APP_URL: z.url().optional(),
  FAKE_GITHUB_APP_KEY_FILE: z.string().min(1).optional(),
});

/** The options of a start from the command line, from the environment. */
export function readSettings(environment: Readonly<Record<string, string | undefined>>) {
  const settings = settingsSchema.safeParse(environment);
  if (!settings.success) throw new Error(z.prettifyError(settings.error));
  const { FAKE_GITHUB_WEB_URL, FAKE_GITHUB_APP_URL, FAKE_GITHUB_APP_KEY_FILE, ...rest } =
    settings.data;
  return {
    host: rest.FAKE_GITHUB_HOST,
    ports: {
      api: rest.FAKE_GITHUB_API_PORT,
      web: rest.FAKE_GITHUB_WEB_PORT,
      control: rest.FAKE_GITHUB_CONTROL_PORT,
      npm: rest.FAKE_GITHUB_NPM_PORT,
      pypi: rest.FAKE_GITHUB_PYPI_PORT,
    },
    ...(rest.FAKE_GITHUB_CONTROL_HOSTS && { controlHosts: rest.FAKE_GITHUB_CONTROL_HOSTS }),
    ...(FAKE_GITHUB_WEB_URL !== undefined && { webUrl: new URL(FAKE_GITHUB_WEB_URL).origin }),
    ...(FAKE_GITHUB_APP_KEY_FILE !== undefined && { appKeyFile: FAKE_GITHUB_APP_KEY_FILE }),
    ...(FAKE_GITHUB_APP_URL !== undefined && {
      app: {
        callbackUrls: [new URL("/auth/github/callback", FAKE_GITHUB_APP_URL).href],
        setupUrl: new URL("/github/setup", FAKE_GITHUB_APP_URL).href,
      },
    }),
  } satisfies FakeGithubOptions;
}
