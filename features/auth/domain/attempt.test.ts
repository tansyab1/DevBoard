import { describe, expect, it } from "vitest";
import {
  allowedAvatar,
  attemptCookie,
  checkAnswer,
  endedAttemptCookie,
  readAttempt,
  readRefusedAccount,
  refusedCookie,
} from "./attempt";
import { checkOwner } from "./session";

const HTTPS = "https://devboard.example";
const HTTP = "http://localhost:3000";
const attempt = { state: "s".repeat(43), verifier: "v".repeat(43) };
const AVATAR = "https://avatars.githubusercontent.com/u/7?v=4";
const account = { githubUserId: 7, login: "some-visitor", displayName: null, avatarUrl: AVATAR };
const pairOf = (setCookie: string) => setCookie.split(";")[0] ?? "";

describe("the cookie of an attempt", () => {
  const value = `${attempt.state}.${attempt.verifier}`;

  it("lives 10 minutes, is HttpOnly and SameSite=Lax, and has the prefix with https", () => {
    expect(attemptCookie(attempt, HTTPS)).toBe(
      `__Host-devboard_sign_in=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600; Secure`,
    );
    expect(attemptCookie(attempt, HTTP)).toBe(
      `devboard_sign_in=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
    );
  });

  it("is removed under the same name and with the same flags", () => {
    expect(endedAttemptCookie(HTTPS)).toBe(
      "__Host-devboard_sign_in=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure",
    );
  });

  it("is read back", () => {
    expect(readAttempt(pairOf(attemptCookie(attempt, HTTPS)), HTTPS)).toEqual(attempt);
    expect(readAttempt(pairOf(attemptCookie(attempt, HTTP)), HTTP)).toEqual(attempt);
  });

  it.each([
    ["no header", null],
    ["the name without the prefix, which a neighbour site could set", `devboard_sign_in=${value}`],
    ["the cookie twice", `__Host-devboard_sign_in=${value}; __Host-devboard_sign_in=${value}`],
    ["only one half", `__Host-devboard_sign_in=${attempt.state}`],
    ["an empty value", "__Host-devboard_sign_in="],
    ["a third part", `__Host-devboard_sign_in=${value}.x`],
  ])("counts as missing with %s", (_case, header) => {
    expect(readAttempt(header, HTTPS)).toBeUndefined();
  });
});

describe("the answer of GitHub", () => {
  const { state } = attempt;

  it("counts with the state of the attempt and one code; other parameters change nothing", () => {
    const answer = { answer: { ...attempt, code: "abc" } };

    expect(checkAnswer(Object.entries({ state, code: "abc" }), attempt)).toEqual(answer);
    expect(
      checkAnswer(
        [
          ["code", "abc"],
          ["iss", "https://evil.test"],
          ["state", state],
          ["next", "https://evil.test"],
          ["next", "//evil.test"],
        ],
        attempt,
      ),
    ).toEqual(answer);
  });

  it.each<[string, string, [string, string][]]>([
    ["no parameters", "invalid_state", []],
    ["no state", "invalid_state", [["code", "a"]]],
    ["an empty state", "invalid_state", Object.entries({ code: "a", state: "" })],
    ["another state", "invalid_state", Object.entries({ code: "a", state: "x".repeat(43) })],
    ["the state in capitals", "invalid_state", Object.entries({ state: state.toUpperCase() })],
    ["an over-long state", "invalid_state", Object.entries({ code: "a", state: `${state}s` })],
    [
      "the right state twice",
      "invalid_state",
      [
        ["state", state],
        ["state", state],
        ["code", "a"],
      ],
    ],
    ["an error without a state", "invalid_state", [["error", "access_denied"]]],
    ["no code", "github_error", [["state", state]]],
    ["an empty code", "github_error", Object.entries({ state, code: "" })],
    ["a code with a line break", "github_error", Object.entries({ state, code: "a\nb" })],
    ["a code of 513 characters", "github_error", Object.entries({ state, code: "a".repeat(513) })],
    [
      "two codes",
      "github_error",
      [
        ["state", state],
        ["code", "a"],
        ["code", "b"],
      ],
    ],
    ["an error", "github_error", Object.entries({ state, error: "access_denied" })],
    ["an error and a code", "github_error", Object.entries({ state, code: "a", error: "" })],
  ])("is refused with %s", (_case, refusal, query) => {
    expect(checkAnswer(query, attempt)).toEqual({ refusal });
  });

  it("is refused without an attempt, before anything else is looked at", () => {
    expect(checkAnswer(Object.entries({ state, code: "a" }), undefined)).toEqual({
      refusal: "missing_verifier",
    });
  });
});

describe("the owner", () => {
  it("is known by the numeric ID and nothing else", () => {
    expect(checkOwner(account, 7)).toBe(account);
    expect(checkOwner(account, 8)).toBeUndefined();
    expect(checkOwner({ ...account, githubUserId: "7" as unknown as number }, 7)).toBeUndefined();
  });
});

describe("avatars", () => {
  it("only from the host of ADR-0006", () => {
    expect(allowedAvatar(AVATAR)).toBe(AVATAR);
  });

  it.each([
    "",
    "/u/7",
    "http://avatars.githubusercontent.com/u/7",
    "https://avatars.githubusercontent.com.evil.test/u/7",
    "https://evilavatars.githubusercontent.com/u/7",
    "https://evil.avatars.githubusercontent.com/u/7",
    "https://avatars.githubusercontent.com:8443/u/7",
    "https://evil@avatars.githubusercontent.com/u/7",
    "https://:evil@avatars.githubusercontent.com/u/7",
    "blob:https://avatars.githubusercontent.com/u/7",
    "javascript:alert(1)",
    `${AVATAR}${"&".repeat(500)}`,
  ])("not %j", (address) => {
    expect(allowedAvatar(address)).toBeNull();
  });
});

describe("the cookie of a refused account", () => {
  const raw = (content: unknown) =>
    `__Host-devboard_refused=${Buffer.from(JSON.stringify(content)).toString("base64url")}`;

  it("lives 60 seconds and holds the login and the avatar of the refused person only", () => {
    const cookie = refusedCookie(account, HTTPS);

    expect(cookie).toMatch(
      /^__Host-devboard_refused=[\w-]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=60; Secure$/,
    );
    expect(readRefusedAccount(pairOf(cookie), HTTPS)).toEqual({
      login: "some-visitor",
      avatarUrl: AVATAR,
    });
  });

  it("can have no avatar, and drops one from elsewhere", () => {
    const cookie = pairOf(refusedCookie({ ...account, avatarUrl: null }, HTTP));

    expect(readRefusedAccount(cookie, HTTP)).toEqual({ login: "some-visitor", avatarUrl: null });
    expect(
      readRefusedAccount(raw({ login: "a", avatarUrl: "https://evil.test/x" }), HTTPS),
    ).toEqual({ login: "a", avatarUrl: null });
  });

  it("is read up to 2,000 characters, and a longer one is not even decoded", () => {
    const content = JSON.stringify({ login: "a", avatarUrl: null });
    // Spaces behind the object are valid JSON. Three bytes give four characters.
    const ofLength = (length: number) =>
      `__Host-devboard_refused=${Buffer.from(content.padEnd((length / 4) * 3)).toString("base64url")}`;

    expect(readRefusedAccount(ofLength(2_000), HTTPS)).toEqual({ login: "a", avatarUrl: null });
    expect(readRefusedAccount(ofLength(2_004), HTTPS)).toBeUndefined();
  });

  it.each([
    ["no cookie", null],
    ["no JSON", "__Host-devboard_refused=abc"],
    ["markup in the login", raw({ login: "<b>x</b>", avatarUrl: null })],
    ["another field", raw({ login: "a", avatarUrl: null, owner: "b" })],
    ["a list", raw([])],
    ["a value that is too long", `__Host-devboard_refused=${"a".repeat(2_001)}`],
  ])("shows nothing with %s", (_case, header) => {
    expect(readRefusedAccount(header, HTTPS)).toBeUndefined();
  });
});
