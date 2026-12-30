import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  endedSessionCookie,
  hashSessionToken,
  readSessionToken,
  sessionCookie,
} from "./session";

const HTTPS = "https://devboard.example";
const HTTP = "http://localhost:3000";
const NAME = "__Host-devboard_session";
const token = createSessionToken();

describe("the token", () => {
  it("is 32 random bytes in base64url", () => {
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
  });

  it("is never the same twice", () => {
    expect(new Set(Array.from({ length: 1_000 }, createSessionToken)).size).toBe(1_000);
  });

  it("is hashed with SHA-256 in hex", () => {
    expect(hashSessionToken(token)).toBe(createHash("sha256").update(token).digest("hex"));
  });
});

describe("the cookie flags", () => {
  it("https: the prefix __Host-, HttpOnly, Secure, SameSite=Lax and Path=/, and no Domain", () => {
    expect(sessionCookie(token, HTTPS)).toBe(
      `${NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure`,
    );
  });

  it("http, which only test and development allow: no prefix and no Secure", () => {
    expect(sessionCookie(token, HTTP)).toBe(
      `devboard_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`,
    );
  });

  it("a cookie that ends the session has the same name and flags, no value and no lifetime", () => {
    expect(endedSessionCookie(HTTPS)).toBe(
      `${NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`,
    );
    expect(endedSessionCookie(HTTP)).toBe(
      "devboard_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
    );
  });
});

describe("reading the cookie", () => {
  it.each([
    ["alone", `${NAME}=${token}`],
    ["between others", `theme=dark; ${NAME}=${token}; a=b=c`],
    ["without spaces", `theme=dark;${NAME}=${token};a=b`],
    ["after spaces and tabs", `theme=dark; \t ${NAME}=${token}`],
    ["beside a name with another character before it", `${NAME}=${token}; \u00a0${NAME}=wrong`],
  ])("finds the token %s", (_case, header) => {
    expect(readSessionToken(header, HTTPS)).toBe(token);
  });

  it("uses the plain name with http", () => {
    expect(readSessionToken(`devboard_session=${token}`, HTTP)).toBe(token);
  });

  it.each([
    ["no header", null],
    ["an empty header", ""],
    ["another cookie", "theme=dark"],
    ["no value", `${NAME}=`],
    ["no equals sign", NAME],
    ["one character too few", `${NAME}=${token.slice(1)}`],
    ["one character too many", `${NAME}=${token}A`],
    ["a character outside base64url", `${NAME}=${token.slice(1)}+`],
    ["quotes", `${NAME}="${token}"`],
    ["a line break at the end", `${NAME}=${token}\n;x=y`.replace("\n", "%0A")],
    ["another letter case in the name", `__host-devboard_session=${token}`],
    ["a name that ends the same", `x${NAME}=${token}`],
    ["the name without the prefix, which a neighbour site could set", `devboard_session=${token}`],
    ["the cookie twice with one value", `${NAME}=${token}; ${NAME}=${token}`],
    ["the cookie twice, first right", `${NAME}=${token}; ${NAME}=wrong`],
    ["the cookie twice, last right", `${NAME}=; ${NAME}=${token}`],
  ])("finds nothing for %s", (_case, header) => {
    expect(readSessionToken(header, HTTPS)).toBeUndefined();
  });

  // A browser gives such a name no protection by its prefix, and a header can hold each of them.
  it.each(["\u00a0", "\u0085", "\v", "\f", "\u00ad", "\ufeff", "\u2003", '"', "x"])(
    "a name with %j before it is another cookie",
    (character) => {
      expect(readSessionToken(`${character}${NAME}=${token}`, HTTPS)).toBeUndefined();
      expect(readSessionToken(`a=b; ${character}${NAME}=${token}`, HTTPS)).toBeUndefined();
    },
  );

  it("two Cookie headers with the cookie count as repeated", () => {
    const headers = new Headers();
    headers.append("cookie", `${NAME}=${token}`);
    headers.append("cookie", `${NAME}=${createSessionToken()}`);

    expect(readSessionToken(headers.get("cookie"), HTTPS)).toBeUndefined();
  });
});
