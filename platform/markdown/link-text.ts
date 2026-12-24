import { GITHUB_HOST } from "./links";

/** Characters that a browser draws as nothing. The last one is an empty Braille cell. */
const NOT_DRAWN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** A word without the punctuation around it. The slash belongs to an address. */
const CORE = /[\p{L}\p{N}].*[\p{L}\p{N}/]/su;
/** The end of a host that somebody would read as one, unlike "3.14", "v1.2" or "e.g". */
const TOP_LEVEL = /\.(?:[a-z]{2,}|xn--[a-z\d-]+)\.?$/;

export function isVisible(text: string): boolean {
  return text.replace(NOT_DRAWN, "").trim() !== "";
}

/**
 * The host of a web address, if the text of its link names another one: "https://github.com/login"
 * for a link to evil.example. A name without a scheme counts too, but not for a link to GitHub, where
 * it is a file or a project ("README.md", "Node.js"). This finds no names in words ("GitHub login"),
 * and no letters that look alike.
 */
export function unnamedHost(text: string, address: URL): string | undefined {
  // An e-mail address has no host here.
  if (address.host === "") return undefined;
  const isOther = (word: string) => {
    const named = addressIn(word.replace(NOT_DRAWN, ""), address.host !== GITHUB_HOST);
    // "https://github.com@evil.example" reads like GitHub, also when it is the right address.
    return named && (named.username !== "" || withoutWww(named) !== withoutWww(address));
  };
  return text.split(/\s+/).some(isOther) ? address.host : undefined;
}

function addressIn(word: string, acceptsBareName: boolean): URL | null {
  const start = word.search(/https?:/i);
  const core = CORE.exec(start === -1 ? word : word.slice(start))?.[0];
  if (core === undefined) return null;
  if (start !== -1) return URL.parse(core);
  const url = acceptsBareName ? URL.parse(`https://${core}`) : null;
  return url && TOP_LEVEL.test(url.hostname) ? url : null;
}

function withoutWww({ host }: URL): string {
  return host.replace(/^www\./, "");
}
