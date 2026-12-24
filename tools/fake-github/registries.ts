/**
 * Two package registries, each on its own port, because `NPM_REGISTRY_URL` and `PYPI_URL` are
 * origins without a path.
 *
 * Sources, read on 2026-12-24:
 * - https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md
 * - https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md
 * - https://docs.pypi.org/api/json/ (its source in github.com/pypi/warehouse, docs/user/api/json.md)
 *
 * Not on these pages, so T-136 compares it: the bodies of a 404, and that PyPI answers a name that
 * is not in its normal form (https://packaging.python.org/en/latest/specifications/name-normalization/)
 * at once instead of with a redirect. Left out: files, tarballs that can be loaded, search, rate
 * limits, validators.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import { command, type Service } from "./failures";
import type { Answer } from "./limits";
import type { Call, Route } from "./server";

const SHORT_FORM = "application/vnd.npm.install-v1+json";
/** A fixed date, so that bodies are the same in every run. */
const PUBLISHED = "2026-01-05T09:00:00.000Z";

const REGISTRIES = ["npm", "pypi"] as const satisfies readonly Service[];
type Registry = (typeof REGISTRIES)[number];

const nameSchema = z.strictObject({ registry: z.enum(REGISTRIES), name: z.string().min(1) });
/** Any text is a version, because a test needs false ones. */
export const packageSchema = nameSchema.extend({
  /** Oldest first; the last one is the latest. */
  versions: z.array(z.string()).min(1),
  summary: z.string().default("A package of the fake registry"),
});
type Package = z.infer<typeof packageSchema>;

/** Python names are equal if they differ only in case and in `-`, `_` and `.`. */
const keyOf = ({ registry, name }: z.infer<typeof nameSchema>): string =>
  `${registry}:${registry === "pypi" ? name.toLowerCase().replaceAll(/[-_.]+/g, "-") : name}`;

export class Packages {
  #byKey: ReadonlyMap<string, Package> = new Map();

  clear(): void {
    this.#byKey = new Map();
  }

  put(input: Package): void {
    this.#byKey = new Map(this.#byKey).set(keyOf(input), input);
  }

  remove(input: z.infer<typeof nameSchema>): void {
    this.#byKey = new Map([...this.#byKey].filter(([key]) => key !== keyOf(input)));
  }

  find(registry: Registry, name: string): Package | undefined {
    return this.#byKey.get(keyOf({ registry, name }));
  }
}

const latestOf = ({ versions }: Package): string => versions.at(-1) ?? "";

// --- npm -----------------------------------------------------------------------------------------

const npmMissing: Answer = { status: 404, body: { error: "Not found" } };

const npmVersion = ({ name, summary }: Package, version: string, origin: string) => {
  const file = `${name.split("/").at(-1)}-${encodeURIComponent(version)}.tgz`;
  const shasum = createHash("sha1").update(`${name}@${version}`).digest("hex");
  return {
    name,
    version,
    description: summary,
    _id: `${name}@${version}`,
    directories: {},
    dist: { shasum, tarball: `${origin}/${name}/-/${file}` },
  };
};

/** `/{package}` and `/{package}/{version}`. A name with a scope has a slash, escaped or not. */
function answerNpm(packages: Packages, { params, headers, url }: Call): Answer {
  const parts = [params.first, params.second, params.third].filter((part) => part !== undefined);
  const isScoped = parts[0]?.startsWith("@") ?? false;
  const name = parts.slice(0, isScoped ? 2 : 1).join("/");
  const [tag, ...rest] = parts.slice(isScoped ? 2 : 1);
  const found = packages.find("npm", name);
  if (!found || rest.length > 0) return npmMissing;

  const versionBody = (version: string) => npmVersion(found, version, url.origin);
  if (tag !== undefined) {
    const version = tag === "latest" ? latestOf(found) : tag;
    return found.versions.includes(version)
      ? { status: 200, body: versionBody(version) }
      : npmMissing;
  }
  const versions = Object.fromEntries(
    found.versions.map((version) => [version, versionBody(version)]),
  );
  const common = { name, "dist-tags": { latest: latestOf(found) }, versions };
  if (headers.accept?.includes(SHORT_FORM)) {
    return {
      status: 200,
      headers: { "content-type": SHORT_FORM },
      body: { ...common, modified: PUBLISHED },
    };
  }
  const times = Object.fromEntries(found.versions.map((version) => [version, PUBLISHED]));
  return {
    status: 200,
    body: {
      _id: name,
      ...common,
      description: found.summary,
      time: { ...times, created: PUBLISHED, modified: PUBLISHED },
    },
  };
}

// --- PyPI ----------------------------------------------------------------------------------------

function answerPypi(packages: Packages, { params, url }: Call): Answer {
  const found = packages.find("pypi", params.project ?? "");
  const version = params.version ?? (found && latestOf(found));
  if (!found || version === undefined || !found.versions.includes(version)) {
    return { status: 404, body: { message: "Not Found" } };
  }
  const page = `${url.origin}/project/${found.name}/`;
  return {
    status: 200,
    body: {
      info: {
        author: "",
        bugtrack_url: null,
        classifiers: [],
        description: found.summary,
        home_page: "",
        license: null,
        name: found.name,
        package_url: page,
        project_url: page,
        project_urls: null,
        release_url: `${page}${encodeURIComponent(version)}/`,
        requires_dist: null,
        requires_python: null,
        summary: found.summary,
        version,
        yanked: false,
        yanked_reason: null,
      },
      last_serial: 1,
      ...(params.version === undefined && {
        releases: Object.fromEntries(found.versions.map((item) => [item, []])),
      }),
      urls: [],
      vulnerabilities: [],
    },
  };
}

export const registryRoutes = (packages: Packages): readonly Route[] => [
  ...["/{first}", "/{first}/{second}", "/{first}/{second}/{third}"].map((path): Route => ({
    service: "npm",
    method: "GET",
    path,
    kind: "npm_package",
    handle: (call) => answerNpm(packages, call),
  })),
  ...["/pypi/{project}/json", "/pypi/{project}/{version}/json"].map((path): Route => ({
    service: "pypi",
    method: "GET",
    path,
    kind: "pypi_project",
    handle: (call) => answerPypi(packages, call),
  })),
];

export const registryControl = (packages: () => Packages) => ({
  putPackage: command(packageSchema, (data) => packages().put(data)),
  removePackage: command(nameSchema, (data) => packages().remove(data)),
});
