/** With the host at once: a browser reads `https:/x` and `https:x` as a path of the page that it shows. */
const WITH_HOST = /^https?:\/\/[^\s/\\]/i;

/** If the address may be a link. That of a live site is free text on GitHub and in `.devboard.yml`. */
export const isWebAddress = (url: string): boolean =>
  WITH_HOST.test(url.trimStart()) && URL.canParse(url);
