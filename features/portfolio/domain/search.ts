interface SearchableApp {
  readonly name: string;
  readonly description: string | null;
  readonly topics: readonly string[];
}

/** One form for text that looks the same: "ứ" is one character, or a "u" with two marks. */
const comparable = (text: string): string => text.toLowerCase().normalize("NFC");

/** The apps with this text in their name, their description or one topic, in the order they came (R-016). */
export function searchApps<App extends SearchableApp>(
  apps: readonly App[],
  query: string,
): readonly App[] {
  const wanted = comparable(query.trim());
  if (wanted === "") return apps;
  return apps.filter(({ name, description, topics }) =>
    [name, description ?? "", ...topics].some((text) => comparable(text).includes(wanted)),
  );
}
