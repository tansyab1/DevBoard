import { z } from "zod";
import { onlyCookie, setCookie } from "./cookie";
import type { OwnerAccount } from "./session";

/** One sign-in that waits for the answer of GitHub. Both values are secrets of the browser that began it. */
export interface Attempt {
  readonly state: string;
  /** For PKCE. GitHub has only its hash until the exchange. */
  readonly verifier: string;
}

/** What GitHub sent back to the browser that began the attempt. */
export interface GithubAnswer extends Attempt {
  readonly code: string;
}

/** ADR-0003. GitHub's code lives as long. */
const ATTEMPT_SECONDS = 600;
/** ADR-0003: the time to show the refusal page. */
const REFUSED_SECONDS = 60;
const ATTEMPT_COOKIE = "devboard_sign_in";
const REFUSED_COOKIE = "devboard_refused";
const LONGEST_REFUSED_COOKIE = 2_000;

const ATTEMPT = /^([\w-]{43})\.([\w-]{43})$/;

/** The value of `Set-Cookie` that ties the attempt to this browser. A new attempt replaces the last one. */
export const attemptCookie = ({ state, verifier }: Attempt, appUrl: string): string =>
  setCookie(ATTEMPT_COOKIE, `${state}.${verifier}`, ATTEMPT_SECONDS, appUrl);

/** The value of `Set-Cookie` that ends the attempt, once an answer with its `state` has come. */
export const endedAttemptCookie = (appUrl: string): string =>
  setCookie(ATTEMPT_COOKIE, "", 0, appUrl);

export function readAttempt(cookieHeader: string | null, appUrl: string): Attempt | undefined {
  const value = onlyCookie(cookieHeader, ATTEMPT_COOKIE, appUrl) ?? "";
  const [, state, verifier] = ATTEMPT.exec(value) ?? [];
  return state !== undefined && verifier !== undefined ? { state, verifier } : undefined;
}

/** All values of the parameters beside `state`: exactly one `code` and no `error`. */
const answerSchema = z.strictObject({
  code: z.tuple([z.string().regex(/^[\w.~+/=-]{1,512}$/)]),
  error: z.tuple([]),
});

type AnswerRefusal = "missing_verifier" | "invalid_state" | "github_error";

/**
 * Checks what came to the callback against the attempt in the cookie. Other parameters are ignored, as RFC
 * 6749 §4.1.2 asks. A refusal holds nothing of what was sent.
 */
export function checkAnswer(
  query: readonly (readonly [name: string, value: string])[],
  attempt: Attempt | undefined,
): { readonly answer: GithubAnswer } | { readonly refusal: AnswerRefusal } {
  if (!attempt) return { refusal: "missing_verifier" };
  const valuesOf = (wanted: string) =>
    query.filter(([name]) => name === wanted).map(([, value]) => value);
  const [state, ...otherStates] = valuesOf("state");
  if (state !== attempt.state || otherStates.length > 0) return { refusal: "invalid_state" };
  const checked = answerSchema.safeParse({ code: valuesOf("code"), error: valuesOf("error") });
  if (!checked.success) return { refusal: "github_error" };
  return { answer: { ...attempt, code: checked.data.code[0] } };
}

const AVATAR_HOST = "avatars.githubusercontent.com";
const LONGEST_ADDRESS = 500;

/** The address, if the browser may load it (ADR-0006), else `null`. */
export function allowedAvatar(address: string): string | null {
  const url = address.length <= LONGEST_ADDRESS ? URL.parse(address) : null;
  // Not `url.origin`: for `blob:https://…` that is the origin of the address inside.
  const isAllowed =
    url?.protocol === "https:" &&
    url.host === AVATAR_HOST &&
    url.username === "" &&
    url.password === "";
  return isAllowed ? url.href : null;
}

export const loginSchema = z.string().regex(/^[\w-]{1,100}$/);

/** What the refusal page may show: who was refused, and nothing about the owner (R-002). */
const refusedSchema = z.strictObject({
  login: loginSchema,
  avatarUrl: z.string().transform(allowedAvatar).nullable(),
});
export type RefusedAccount = Readonly<z.infer<typeof refusedSchema>>;

/** The value of `Set-Cookie` that tells `/access-denied` who was refused, for a minute. */
export const refusedCookie = ({ login, avatarUrl }: OwnerAccount, appUrl: string): string =>
  setCookie(
    REFUSED_COOKIE,
    Buffer.from(JSON.stringify({ login, avatarUrl })).toString("base64url"),
    REFUSED_SECONDS,
    appUrl,
  );

/** The refused account in a `Cookie` header, or `undefined`. A browser can send anything, so it is checked. */
export function readRefusedAccount(
  cookieHeader: string | null,
  appUrl: string,
): RefusedAccount | undefined {
  const value = onlyCookie(cookieHeader, REFUSED_COOKIE, appUrl);
  if (value === undefined || value.length > LONGEST_REFUSED_COOKIE) return undefined;
  try {
    const text = Buffer.from(value, "base64url").toString();
    return refusedSchema.safeParse(JSON.parse(text)).data;
  } catch {
    // Not JSON. The page then shows no name, as without the cookie.
    return undefined;
  }
}
