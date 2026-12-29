import { generateKeyPairSync } from "node:crypto";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { describe, expect, test } from "vitest";
import { signAppJwt } from "./app-jwt";

const APP_ID = 3001;
const NOW = Date.parse("2026-12-29T12:00:00.900Z");
const NOW_SECONDS = Math.floor(NOW / 1_000);
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

const verified = async (jwt: string) =>
  (await jwtVerify(jwt, publicKey, { algorithms: ["RS256"], currentDate: new Date(NOW) })).payload;

describe("the JWT of the App", () => {
  test("is signed with RS256 by the App key and names the App and two times only", async () => {
    const jwt = await signAppJwt(APP_ID, privateKey, NOW);

    expect(decodeProtectedHeader(jwt)).toEqual({ alg: "RS256" });
    expect(await verified(jwt)).toEqual({
      iss: "3001",
      iat: expect.any(Number) as number,
      exp: expect.any(Number) as number,
    });
  });

  test("lives 10 minutes at most, and also works when our clock is a minute ahead", async () => {
    const { iat = 0, exp = 0 } = await verified(await signAppJwt(APP_ID, privateKey, NOW));

    expect(exp - iat).toBe(600);
    expect(iat).toBe(NOW_SECONDS - 60);
    expect(exp).toBeLessThan(NOW_SECONDS + 600);
  });
});
