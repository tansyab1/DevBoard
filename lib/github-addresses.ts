const AVATAR_HOST = "avatars.githubusercontent.com";
const PAGE_HOST = "github.com";
const LONGEST_ADDRESS = 500;

/** The address, if it is on exactly this host, with https and without an account, else `null`. */
function onHost(address: string, host: string): URL | null {
  const url = URL.parse(address);
  // Not `url.origin`: for `blob:https://…` that is the origin of the address inside.
  const isAllowed =
    url?.protocol === "https:" && url.host === host && url.username === "" && url.password === "";
  return isAllowed ? url : null;
}

/** The address of a picture, if the browser may load it (ADR-0006), else `null`. */
export function allowedAvatar(address: string): string | null {
  if (address.length > LONGEST_ADDRESS) return null;
  return onHost(address, AVATAR_HOST)?.href ?? null;
}

/** The picture in twice its size on the screen (ux-spec.md §6), if the browser may load it. */
export function sharpAvatar(address: string | null | undefined, size: number): string | null {
  const allowed = address ? allowedAvatar(address) : null;
  if (!allowed) return null;
  const url = new URL(allowed);
  url.searchParams.set("s", String(2 * size));
  return url.href;
}

/** The address, if a link may say that it leads to GitHub, else `null`. */
export function githubPage(address: string): string | null {
  return onHost(address, PAGE_HOST)?.href ?? null;
}
