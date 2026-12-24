export interface RepositoryFile {
  readonly owner: string;
  readonly repo: string;
  /** The synced commit. For release notes, their tag. */
  readonly ref: string;
  /** "docs/roadmap.md". Empty for release notes, whose links start at the root of the repository. */
  readonly path: string;
}

export const GITHUB_HOST = "github.com";
const GITHUB = `https://${GITHUB_HOST}`;
const ALLOWED_PROTOCOLS = ["https:", "http:", "mailto:"];
/** A host that no link can mean, because `.invalid` is reserved (RFC 2606). */
const NO_HOST = "https://relative.invalid";

/**
 * Gives the address that a link of this file may have, or nothing if the link must go. The result is
 * always absolute, and written by the URL parser that browsers use too.
 */
export function linkResolver(file: RepositoryFile): (href: string) => string | undefined {
  const repository = `${GITHUB}/${segments(`${file.owner}/${file.repo}`)}/`;
  const root = `${repository}blob/${segments(file.ref)}/`;
  const base = root + segments(file.path);
  const isInRepository = (url: string) => url.startsWith(repository);
  // An owner or a branch named ".." would move the base itself, and an empty name gives no repository.
  const hasBase =
    file.owner !== "" && file.repo !== "" && file.ref !== "" && URL.parse(root)?.href === root;

  return (href) => {
    const absolute = URL.parse(href);
    if (absolute) return isAllowed(absolute) ? absolute.href : undefined;
    // "//host", also when it is written with backslashes or a tab between the slashes.
    if (URL.parse(href, NO_HOST)?.origin !== NO_HOST) return undefined;

    const url = href.startsWith("/") ? URL.parse(`.${href}`, root) : URL.parse(href, base);
    return hasBase && url && isInRepository(url.href) ? url.href : undefined;
  };
}

/** "https://github.com@evil.example/" leads to evil.example, so no address may name a user. */
function isAllowed({ protocol, username, password }: URL): boolean {
  return ALLOWED_PROTOCOLS.includes(protocol) && username === "" && password === "";
}

function segments(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}
