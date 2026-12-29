/** If the address may be a link. That of a live site is free text on GitHub and in `.devboard.yml`. */
export const isWebAddress = (url: string): boolean =>
  URL.canParse(url) && ["https:", "http:"].includes(new URL(url).protocol);
