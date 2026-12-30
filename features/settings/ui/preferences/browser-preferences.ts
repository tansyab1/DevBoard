import {
  DARK_SCREEN,
  parsePreference,
  preferenceCookie,
  type PreferenceName,
  type Preferences,
  storedPreferences,
} from "@/lib/preferences";

/*
 * The choices in the open page. The attributes of `<html>` hold them, as the server wrote them, so they
 * also work in a browser that refuses cookies: until the next page load.
 */

const CHANNEL = "devboard_preferences";

const listeners = new Set<() => void>();
/** To the other tabs. Null while nothing listens, and in a browser that refuses it. */
let otherTabs: BroadcastChannel | null = null;

/** Undefined where no server wrote the attributes, such as in a component test. */
export const currentPreference = <Name extends PreferenceName>(name: Name) =>
  parsePreference(name, document.documentElement.dataset[name]);

/** Calls back after every change, also one from another tab. */
export function subscribeToPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Puts the class of the theme on the page and tells the controls. */
export function showPreferences(): void {
  const theme = currentPreference("theme");
  const isDark = theme === "dark" || (theme !== "light" && window.matchMedia(DARK_SCREEN).matches);
  document.documentElement.classList.toggle("dark", isDark);
  listeners.forEach((tell) => tell());
}

function takeOver(choices: Partial<Preferences>): void {
  Object.assign(
    document.documentElement.dataset,
    Object.fromEntries(Object.entries(choices).filter(([, value]) => value !== undefined)),
  );
  showPreferences();
}

/** Shows the choice at once, keeps it in this browser and tells its other tabs. */
export function choosePreference<Name extends PreferenceName>(
  name: Name,
  value: Preferences[Name],
): void {
  takeOver({ [name]: value });
  try {
    document.cookie = preferenceCookie(name, value, location.protocol === "https:");
  } catch {
    // The browser refuses cookies. The choice then holds until the next page load.
  }
  // The values themselves: the cookie may reach the other tab later than the message.
  otherTabs?.postMessage({
    theme: currentPreference("theme"),
    density: currentPreference("density"),
  });
}

function openChannel(): BroadcastChannel | null {
  try {
    return new BroadcastChannel(CHANNEL);
  } catch {
    // Some browsers refuse it together with cookies. Then each tab keeps its own choice.
    return null;
  }
}

/** Follows the operating system, the other tabs, and the time that a page waited for "Back". */
export function watchPreferences(): () => void {
  const screen = window.matchMedia(DARK_SCREEN);
  const channel = openChannel();
  const fromOtherTab = ({ data }: MessageEvent<Partial<Record<PreferenceName, unknown>> | null>) =>
    takeOver({
      theme: parsePreference("theme", data?.theme),
      density: parsePreference("density", data?.density),
    });
  const afterBack = ({ persisted }: PageTransitionEvent) => {
    if (persisted) takeOver(storedPreferences(document.cookie));
  };

  otherTabs = channel;
  screen.addEventListener("change", showPreferences);
  channel?.addEventListener("message", fromOtherTab);
  window.addEventListener("pageshow", afterBack);
  return () => {
    otherTabs = null;
    screen.removeEventListener("change", showPreferences);
    channel?.close();
    window.removeEventListener("pageshow", afterBack);
  };
}
