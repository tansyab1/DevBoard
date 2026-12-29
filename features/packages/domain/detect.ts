import { z } from "zod";

/** A package that a repository names in one of its files. */
export interface PackageName {
  readonly registry: "npm" | "pypi";
  readonly name: string;
}

/** A stored file of a repository. Its `source` is JSON that holds the known fields only (ADR-0006). */
interface Manifest {
  readonly path: string;
  readonly source: string | null;
}

/** The limit of npm. PyPI names none, and an address needs one. */
const MAX_NAME = 214;

/**
 * - npm: https://docs.npmjs.com/cli/v11/configuring-npm/package-json#name and
 *   https://github.com/npm/validate-npm-package-name. A name with a scope may begin with an underscore.
 *   Old packages have capitals, such as `JSONStream`. In a name with a scope they are refused.
 * - PyPI: https://packaging.python.org/en/latest/specifications/name-normalization/#name-format
 */
const NAME_FORMS = {
  npm: /^(?:@[a-z\d-][a-z\d._-]*\/[a-z\d_][a-z\d._-]*|[A-Za-z\d][A-Za-z\d._-]*)$/,
  pypi: /^[A-Za-z\d](?:[A-Za-z\d._-]*[A-Za-z\d])?$/,
} as const;
const NOT_AT_NPM = new Set(["node_modules", "favicon.ico"]);

/** Whether the registry can have a package of this name. Another name must not get into an address. */
export const hasValidName = ({ registry, name }: PackageName): boolean =>
  name.length <= MAX_NAME &&
  NAME_FORMS[registry].test(name) &&
  !(registry === "npm" && NOT_AT_NPM.has(name.toLowerCase()));

const npmManifest = z.object({ name: z.string(), private: z.boolean().default(false) });
const pythonManifest = z.object({ project: z.object({ name: z.string() }) });

/** The packages of a repository (R-022). Which of them may be looked up is decided elsewhere (R-023). */
export function detectPackages(files: readonly Manifest[]): readonly PackageName[] {
  const read = <T>(path: string, schema: z.ZodType<T>): T | undefined =>
    schema.safeParse(parse(files.find((file) => file.path === path)?.source)).data;
  const npm = read("package.json", npmManifest);
  const python = read("pyproject.toml", pythonManifest);

  const found: PackageName[] = [];
  if (npm && !npm.private) found.push({ registry: "npm", name: npm.name });
  if (python) found.push({ registry: "pypi", name: python.project.name });
  return found.filter(hasValidName);
}

/** A text that an older version stored as it was read may be no JSON. The next sync replaces it. */
function parse(source: string | null | undefined): unknown {
  try {
    return JSON.parse(source ?? "null");
  } catch {
    return undefined;
  }
}
