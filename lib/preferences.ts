export interface Preferences {
  readonly theme: "light" | "dark" | "system";
  readonly density: "compact" | "comfortable";
}
export type PreferenceName = keyof Preferences;
export type Theme = Preferences["theme"];
export type Density = Preferences["density"];

const CHOICES: { readonly [Name in PreferenceName]: readonly Preferences[Name][] } = {
  theme: ["light", "dark", "system"],
  density: ["compact", "comfortable"],
};
/**
 * The theme and the density that the owner has chosen, each in a cookie of its own: the server reads them,
 * so the first paint is right (architecture §8). They hold one word without personal data.
 *
 * Name, prefix and flags follow the session cookie (ADR-0003). They cannot be `HttpOnly`, because the page
 * writes them.
 */
const COOKIES: Readonly<Record<PreferenceName, string>> = {
  theme: "devboard_theme",
  density: "devboard_density",
};
const SECURE_PREFIX = "__Host-";
const YEAR_SECONDS = 365 * 24 * 60 * 60;

export const DARK_SCREEN = "(prefers-color-scheme: dark)";

/** Before the first paint, for "system" only: the server cannot know the theme of the screen. */
export const THEME_SCRIPT = `if(matchMedia("${DARK_SCREEN}").matches)document.documentElement.classList.add("dark")`;

/** Undefined for everything that is not exactly one of the choices. */
export function parsePreference<Name extends PreferenceName>(
  name: Name,
  value: unknown,
): Preferences[Name] | undefined {
  return CHOICES[name].find((choice) => choice === value);
}

type ReadCookie = (name: string) => string | undefined;

/** With `https` only the name with the prefix is written, so that one counts first. */
const readPreference = <Name extends PreferenceName>(name: Name, read: ReadCookie) =>
  parsePreference(name, read(SECURE_PREFIX + COOKIES[name]) ?? read(COOKIES[name]));

/** What to show: a missing or unknown value is the default. */
export const readPreferences = (read: ReadCookie): Preferences => ({
  theme: readPreference("theme", read) ?? "system",
  density: readPreference("density", read) ?? "compact",
});

/** What the text of `document.cookie` holds. A missing or unknown value stays undefined. */
export function storedPreferences(cookies: string): Partial<Preferences> {
  const values = new Map(
    cookies.split("; ").map((pair): [string, string] => {
      const [name = "", ...value] = pair.split("=");
      return [name, value.join("=")];
    }),
  );
  const read: ReadCookie = (name) => values.get(name);
  return { theme: readPreference("theme", read), density: readPreference("density", read) };
}

/** The text for `document.cookie`. */
export function preferenceCookie<Name extends PreferenceName>(
  name: Name,
  value: Preferences[Name],
  isSecure: boolean,
): string {
  return [
    `${isSecure ? SECURE_PREFIX : ""}${COOKIES[name]}=${value}`,
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${YEAR_SECONDS}`,
    ...(isSecure ? ["Secure"] : []),
  ].join("; ");
}
