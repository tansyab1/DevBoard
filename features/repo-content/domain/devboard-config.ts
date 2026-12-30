import {
  type Alias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  visit,
  type ParsedNode,
  type YAMLMap,
} from "yaml";
import { z } from "zod";
import { isWebAddress } from "@/lib/web-address";

/*
 * `.devboard.yml` (R-012). The file comes from strangers: it is only read as a tree, so no alias is ever
 * followed, no tag builds a value, and no key of the file becomes the key of an object.
 *
 *   status: maintained
 *   links:
 *     docs: https://docs.example.com
 *     demo: https://demo.example.com
 *     site: https://example.com
 *     package: https://www.npmjs.com/package/example
 *     custom:
 *       - label: Status page
 *         url: https://status.example.com
 */

/** Raise it with every change of what is stored: the file is then fetched again after the next push. */
export const CONFIG_VERSION = 1;
/**
 * The worst file found of this size takes 0.4 s and 200 MB, and one of 1 MB, the limit of the other files,
 * 7 s and 1.3 GB in the one process of the worker. A useful one has less than 1 KB.
 */
export const MAX_CONFIG_BYTES = 64 * 1_024;
const MAX_URL = 2_048;
/** The limit of the contract. */
const MAX_LABEL = 80;
const MAX_CUSTOM_LINKS = 20;

const STATUSES = ["idea", "building", "released", "maintained", "archived"] as const;
/** The names that DevBoard gives such links. That of a package comes from its address. */
const LABELS = { docs: "Docs", demo: "Demo", site: "Live site" } as const;

const settingsForm = z.object({
  status: z.enum(STATUSES).nullable(),
  links: z.array(
    z.object({
      type: z.enum(["docs", "demo", "site", "package", "custom"]),
      label: z.string(),
      url: z.string(),
    }),
  ),
});
type Settings = z.infer<typeof settingsForm>;
type OwnLink = Settings["links"][number];
const NOTHING: Settings = { status: null, links: [] };

const line = z.int().positive();
const warningForm = z.union([
  z.object({ code: z.literal("unknown_key"), line, key: z.string() }),
  z.object({ code: z.enum(["invalid_status", "invalid_link"]), line }),
  z.object({ code: z.literal("failed"), line: line.optional() }),
  z.object({ code: z.literal("too_large") }),
]);
/** Why the file is ignored. `failed` without a line is a file that could not be read at all. */
export type ConfigWarning = z.infer<typeof warningForm>;

/** The columns of a stored file that this needs. Its `source` is JSON, and never the text of the file. */
interface Stored {
  readonly source: string | null;
  readonly warningCode: string | null;
}

/** Ends the reading of a file at its first mistake. */
class Mistake extends Error {
  constructor(readonly warning: ConfigWarning) {
    super(warning.code);
  }
}

/** What is stored of a file: its settings, or where its first mistake is. */
export function keepConfig(text: string): Stored {
  try {
    return { source: JSON.stringify(readSettings(text)), warningCode: null };
  } catch (error) {
    // The parser can also throw, for example if the text goes too deep.
    const { code, ...place }: ConfigWarning =
      error instanceof Mistake ? error.warning : { code: "failed" };
    return { source: JSON.stringify(place), warningCode: code };
  }
}

/** The settings of a stored file. A file that is missing or has a mistake sets nothing. */
export function settingsOf(stored: Stored | undefined): Settings {
  if (!stored || stored.warningCode !== null) return NOTHING;
  return settingsForm.safeParse(parsed(stored.source)).data ?? NOTHING;
}

export function warningOf(stored: Stored | undefined): ConfigWarning | null {
  if (!stored || stored.warningCode === null) return null;
  const { source, warningCode: code } = stored;
  const place = z.record(z.string(), z.unknown()).safeParse(parsed(source)).data;
  return warningForm.safeParse({ ...place, code }).data ?? { code: "failed" };
}

function parsed(source: string | null): unknown {
  try {
    return JSON.parse(source ?? "null");
  } catch {
    return null;
  }
}

function readSettings(text: string): Settings {
  // Not `too_large`, whose text for the owner says "larger than 1 MB".
  if (new TextEncoder().encode(text).length > MAX_CONFIG_BYTES)
    throw new Mistake({ code: "failed" });
  const counter = new LineCounter();
  const document = parseDocument(text, {
    schema: "core",
    lineCounter: counter,
    prettyErrors: false,
    // Its check compares each key with all others. `entriesOf` does it.
    uniqueKeys: false,
  });
  const lineAt = (offset: number) => counter.linePos(offset).line;
  const lineOf = ({ range }: Pick<ParsedNode, "range">) => lineAt(range[0]);
  const refuse = (at: number, code: "failed" | "invalid_status" | "invalid_link" = "failed") =>
    new Mistake({ code, line: at });

  // A custom tag is only a warning for the parser.
  const [found] = [...document.errors, ...document.warnings];
  if (found) throw refuse(lineAt(found.pos[0]));
  visit(document, {
    Alias: (_, alias) => {
      throw refuse(lineOf(alias as Alias.Parsed));
    },
  });

  /** The values of a map by their keys, each with its line. Only these keys may be there, and each once. */
  function* entriesOf<K extends string>(map: YAMLMap.Parsed, known: readonly K[]) {
    const seen = new Set<K>();
    for (const pair of map.items) {
      const { key, value } = pair;
      if (!isScalar(key)) throw refuse(lineOf(key));
      const name = known.find((one) => one === key.value);
      if (!name) {
        const shown = shownKey(key.source);
        throw new Mistake({ code: "unknown_key", line: lineOf(key), key: shown });
      }
      if (seen.has(name)) throw refuse(lineOf(key));
      seen.add(name);
      yield { name, value, line: value ? lineOf(value) : lineOf(key) };
    }
  }

  const readUrl = (value: ParsedNode | null, at: number): string => {
    const url = isScalar(value) ? value.value : null;
    if (typeof url !== "string" || !isLink(url)) throw refuse(at, "invalid_link");
    return url;
  };

  function readCustom(item: ParsedNode, at: number): OwnLink {
    if (!isMap(item)) throw refuse(at);
    let [label, url]: (string | undefined)[] = [];
    for (const { name, value, line: here } of entriesOf(item, ["label", "url"])) {
      if (name === "url") url = readUrl(value, here);
      else if (isScalar(value) && typeof value.value === "string" && isLabel(value.value))
        label = value.value;
      else throw refuse(here);
    }
    if (label === undefined || url === undefined) throw refuse(at);
    return { type: "custom", label, url };
  }

  function* readLinks(links: YAMLMap.Parsed): Generator<OwnLink> {
    for (const { name, value, line: at } of entriesOf(links, [...LINK_KEYS, "custom"])) {
      if (name !== "custom") {
        const url = readUrl(value, at);
        yield { type: name, label: name === "package" ? packageLabel(url) : LABELS[name], url };
        continue;
      }
      if (!isSeq(value)) throw refuse(at);
      const seen = new Set<string>();
      for (const item of value.items) {
        const here = lineOf(item);
        const link = readCustom(item, here);
        // One address twice would be the same link to the interface.
        if (seen.has(link.url) || seen.size === MAX_CUSTOM_LINKS) throw refuse(here);
        seen.add(link.url);
        yield link;
      }
    }
  }

  const { contents } = document;
  if (contents === null || (isScalar(contents) && contents.value === null)) return NOTHING;
  if (!isMap(contents)) throw refuse(lineOf(contents));
  let settings = NOTHING;
  for (const { name, value, line: at } of entriesOf(contents, ["status", "links"])) {
    if (name === "status") {
      const status = STATUSES.find((one) => isScalar(value) && one === value.value);
      if (!status) throw refuse(at, "invalid_status");
      settings = { ...settings, status };
    } else {
      if (!isMap(value)) throw refuse(at);
      settings = { ...settings, links: [...readLinks(value)] };
    }
  }
  return settings;
}

const LINK_KEYS = ["docs", "demo", "site", "package"] as const;

const isLink = (url: string): boolean =>
  url.length <= MAX_URL && !/[\s\p{C}]/u.test(url) && isWebAddress(url);

/**
 * Control characters, halves of characters, line ends, and those that change the direction of text. A Hebrew or
 * Arabic label with a direction mark, such as U+200F or U+061C, is thus refused too.
 */
const HARMFUL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
const isShort = (text: string): boolean => [...text].length <= MAX_LABEL;
/** A character that shows something. Some letters and symbols are empty by design, such as U+2800. */
const VISIBLE = /[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u;
const isLabel = (text: string): boolean =>
  VISIBLE.test(text) && isShort(text) && text.search(HARMFUL) === -1;

const shortened = (text: string): string =>
  isShort(text) ? text : `${[...text].slice(0, MAX_LABEL - 1).join("")}…`;
const shownKey = (key: string): string => shortened(key.replace(HARMFUL, "\uFFFD"));

const PACKAGE_PAGE =
  /^https:\/\/(?:www\.npmjs\.com\/package|pypi\.org\/project)\/([^?#]+?)\/?(?:[?#]|$)/;

/** The name of the package, or the host if the address has none. */
function packageLabel(url: string): string {
  const name = PACKAGE_PAGE.exec(url)?.[1] ?? "";
  try {
    const decoded = decodeURIComponent(name);
    if (isLabel(decoded)) return decoded;
  } catch {
    // An address with half of a character. The host is what is left to show.
  }
  return shortened(new URL(url).hostname);
}
