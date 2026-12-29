import { z } from "zod";
import { allowedAvatar, githubPage } from "@/lib/github-addresses";
import type { Repository } from "../gateway";

/*
 * The fields of GitHub's answers. Names, texts and addresses in them come from strangers. A value of the
 * wrong form fails the whole answer, because DevBoard cannot say what it means; an address that it must not
 * show only becomes `null`, or one that DevBoard builds. The limits are far above those of GitHub, and are there to bound what is stored.
 */

const LONGEST_NAME = 100;
const LONGEST_TITLE = 1_024;
const LONGEST_TEXT = 10_000;
const LONGEST_ADDRESS = 2_048;
const GITHUB = "https://github.com";

/** PostgreSQL refuses a text with the character 0, and with it the whole sync. */
export const storable = (text: string): string => text.replaceAll("\0", "\uFFFD");

/** The ID of anything at GitHub. */
export const id = z.int().positive();
/** The columns for numbers have four bytes. */
export const count = z.int32().nonnegative();
export const itemNumber = z.int32().positive();
export const time = z.iso.datetime({ offset: true }).transform((text) => new Date(text));

export const title = z.string().max(LONGEST_TITLE).transform(storable);
export const text = z.string().max(LONGEST_TEXT).transform(storable);
/** The login of an account that can own a repository. */
export const ownerLogin = z
  .string()
  .max(LONGEST_NAME)
  .regex(/^[\w-]+$/);
export const repositoryName = z
  .string()
  .max(LONGEST_NAME)
  .regex(/^(?!\.{1,2}$)[\w.-]+$/);

/**
 * A page of GitHub about something in this repository. An address on another host is replaced by the one that
 * DevBoard builds from the names and `path`.
 */
export function pageOf(
  address: string,
  { owner, name }: Pick<Repository, "owner" | "name">,
  ...path: readonly (string | number)[]
): string {
  const found = address.length > LONGEST_ADDRESS ? null : githubPage(address);
  // Half of a character, which JSON can hold, cannot be encoded.
  const own = [owner, name, ...path].map((part) => encodeURIComponent(String(part).toWellFormed()));
  return found ?? `${GITHUB}/${own.join("/")}`;
}

/** An address that somebody typed into a form. GitHub does not check it, and an empty one is common. */
export const webAddress = z
  .string()
  .nullish()
  .transform((address) => {
    if (!address || address.length > LONGEST_ADDRESS) return null;
    const url = URL.parse(address);
    const isAllowed =
      url !== null &&
      ["https:", "http:"].includes(url.protocol) &&
      url.username === "" &&
      url.password === "";
    return isAllowed ? url.href : null;
  });

const BOT = "[bot]";

export interface Person {
  readonly id: number;
  readonly login: string;
  /** `null` if the browser may not load the picture (ADR-0006). */
  readonly avatarUrl: string | null;
  readonly isBot: boolean;
}

export const personFields = z.looseObject({
  id,
  login: z
    .string()
    .max(LONGEST_NAME)
    .regex(/^[\w-]+(\[bot\])?$/),
  avatar_url: z.string(),
  type: z.string(),
});

export const toPerson = (person: z.infer<typeof personFields>): Person => ({
  id: person.id,
  login: person.login,
  avatarUrl: allowedAvatar(person.avatar_url),
  isBot: person.type === "Bot" || person.login.endsWith(BOT),
});
