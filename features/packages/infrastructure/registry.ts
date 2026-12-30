import "server-only";
import { z } from "zod";
import {
  OutboundError,
  type OutboundErrorCode,
  type OutboundFetch,
} from "@/platform/http/outbound";
import type { Logger } from "@/platform/logging";
import { hasValidName, type PackageName } from "../domain/detect";

const OK = 200;
const NOT_FOUND = 404;

export type LookupFailure =
  OutboundErrorCode | "invalid_name" | "unexpected_status" | "invalid_answer";

/** The names of the states are those of `packages.lookup_status`. */
export type Lookup =
  | { readonly status: "found"; readonly version: string }
  | { readonly status: "not_published" }
  | { readonly status: "failed"; readonly code: LookupFailure };

/** Asks a registry once for the latest version. It rejects only if the caller cancels. */
export type RegistryClient = (
  item: PackageName,
  options?: { readonly signal?: AbortSignal },
) => Promise<Lookup>;

interface RegistryClientOptions {
  readonly config: Readonly<Record<"npmRegistryUrl" | "pypiUrl", string>>;
  /** Of `createOutboundFetch()`, which limits hosts, time and size and follows no redirect of a registry. */
  readonly fetch: OutboundFetch;
  readonly log: Logger;
}

/** The limit of npm (https://github.com/npm/node-semver). */
const MAX_VERSION = 256;
const version = (form: RegExp) => z.string().max(MAX_VERSION).regex(form);
const npmAnswer = z
  .object({ version: version(/^\d+\.\d+\.\d+(?:[-+][\dA-Za-z.+-]+)?$/) })
  .transform((answer) => answer.version);
/** Wider than PEP 440, because PyPI still has versions from before it, such as `2004d`. */
const pypiAnswer = z
  .object({ info: z.object({ version: version(/^\d[\dA-Za-z.!+_-]*$/) }) })
  .transform((answer) => answer.info.version);

/** PyPI redirects from every other form of a name. */
const normalForm = (name: string): string => name.toLowerCase().replaceAll(/[-_.]+/g, "-");

/**
 * The caller has checked that the repository is public (R-023). A failure is logged with its code, and
 * without the name.
 */
export function createRegistryClient(options: RegistryClientOptions): RegistryClient {
  const { config, fetch, log } = options;
  const registries = {
    npm: {
      // Not the whole package: that can be over 10 MB, and has every version.
      addressOf: (name: string) => `${config.npmRegistryUrl}/${encodeURIComponent(name)}/latest`,
      answer: npmAnswer,
    },
    pypi: {
      addressOf: (name: string) => `${config.pypiUrl}/pypi/${normalForm(name)}/json`,
      answer: pypiAnswer,
    },
  };

  return async (item, { signal } = {}) => {
    const fail = (code: LookupFailure, status?: number): Lookup => {
      log.warn("The lookup of a package version failed", { registry: item.registry, code, status });
      return { status: "failed", code };
    };
    if (!hasValidName(item)) return fail("invalid_name");

    const { addressOf, answer } = registries[item.registry];
    try {
      const response = await fetch(addressOf(item.name), {
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === NOT_FOUND) return { status: "not_published" };
      if (response.status !== OK) return fail("unexpected_status", response.status);
      const { data } = answer.safeParse(await readJson(response));
      return data === undefined ? fail("invalid_answer") : { status: "found", version: data };
    } catch (error) {
      if (error instanceof OutboundError) return fail(error.code);
      throw error;
    }
  };
}

/** `undefined` if it is no JSON. The error quotes the answer, so it is dropped. */
const readJson = (response: Response): Promise<unknown> => response.json().catch(() => undefined);
