import { describe, expect, it } from "vitest";
import { setCookie } from "@/features/auth/domain/cookie";
import { noticeFor, SIGNED_OUT_NOTICE } from "./notice";

const HTTPS = "https://devboard.test";
const HTTP = "http://localhost:3000";

/** The header that a browser sends after an answer with this cookie. */
const cookieFor = (value: string, appUrl = HTTPS) =>
  setCookie(SIGNED_OUT_NOTICE.cookie, value, 60, appUrl).split(";")[0] ?? "";
const SIGNED_OUT = cookieFor(SIGNED_OUT_NOTICE.value);

describe("noticeFor", () => {
  it("a broken sign-in and a deletion need only the address", () => {
    expect(noticeFor({ error: "sign_in_failed" }, null, HTTPS)).toBe("failed");
    expect(noticeFor({ deleted: "1" }, null, HTTPS)).toBe("deleted");
  });

  it("the signed-out-everywhere notice needs the notice cookie and the query", () => {
    expect(noticeFor({ signedOut: "all" }, SIGNED_OUT, HTTPS)).toBe("signedOutEverywhere");
    expect(noticeFor({ signedOut: "all" }, cookieFor("all", HTTP), HTTP)).toBe(
      "signedOutEverywhere",
    );
    expect(noticeFor({ signedOut: "all" }, null, HTTPS)).toBeUndefined();
    expect(noticeFor({}, SIGNED_OUT, HTTPS)).toBeUndefined();
  });

  it.each([
    ["another value", cookieFor("some")],
    ["no value", cookieFor("")],
    ["no prefix, so another site on the host may have set it", cookieFor("all", HTTP)],
    ["a second one, because one of them was planted", `${SIGNED_OUT}; ${SIGNED_OUT}`],
  ])("a notice cookie with %s does not count", (_case, cookie) => {
    expect(noticeFor({ signedOut: "all" }, cookie, HTTPS)).toBeUndefined();
  });

  it.each([
    [{}],
    [{ error: "access_denied" }],
    [{ error: "<b>Your account is locked</b>" }],
    [{ error: "" }],
    [{ error: ["sign_in_failed", "sign_in_failed"] }],
    [{ deleted: "true" }],
    [{ deleted: ["1", "1"] }],
    [{ signedOut: "one" }],
    [{ signedOut: ["all", "all"] }],
    [{ notice: "deleted" }],
  ])("the address %j shows nothing", (query) => {
    expect(noticeFor(query, SIGNED_OUT, HTTPS)).toBeUndefined();
  });

  it("a broken sign-in counts more than what happened before it", () => {
    const query = { signedOut: "all", deleted: "1", error: "sign_in_failed" };

    expect(noticeFor(query, SIGNED_OUT, HTTPS)).toBe("failed");
  });
});
