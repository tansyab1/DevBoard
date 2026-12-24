import { beforeEach, expect, test, vi } from "vitest";
import { getConfig } from "@/platform/config";
import { requireOwner } from "../application/require-owner";
import { requireOwnerPage } from "./owner-page";

const { pageHeaders } = vi.hoisted(() => ({ pageHeaders: vi.fn<() => Promise<Headers>>() }));
vi.mock("next/headers", () => ({ headers: pageHeaders }));
vi.mock("@/platform/config", () => ({ getConfig: vi.fn() }));
vi.mock("./owner-check", () => ({ webOwnerCheck: vi.fn() }));
vi.mock("../application/require-owner", () => ({ requireOwner: vi.fn() }));

const LIMIT = 300;
const TO_SIGN_IN = { digest: "NEXT_REDIRECT;replace;/sign-in;307;" };
const open = (headers: Record<string, string>) => {
  pageHeaders.mockResolvedValue(new Headers(headers));
  return requireOwnerPage();
};
const foreign = (mode: string, destination: string) => ({
  "Sec-Fetch-Site": "cross-site",
  "Sec-Fetch-Mode": mode,
  "Sec-Fetch-Dest": destination,
});

beforeEach(() => {
  vi.mocked(getConfig).mockReturnValue({ trustedProxyHops: 0 } as ReturnType<typeof getConfig>);
  vi.mocked(requireOwner).mockReset().mockResolvedValue();
});

/** The other tests of this guard are in tests/integration/sessions.test.ts, with a database. */
test("images and frames of another site do not use up the limit of the owner", async () => {
  for (const headers of [foreign("no-cors", "image"), foreign("navigate", "iframe")]) {
    for (let count = 0; count < LIMIT; count += 1) {
      await expect(open(headers)).rejects.toMatchObject(TO_SIGN_IN);
    }
  }
  expect(requireOwner).not.toHaveBeenCalled();

  // Neither our own page, nor a link on another site, nor an old browser is refused, and each counts.
  const counted: Record<string, string>[] = [
    foreign("navigate", "document"),
    { "Sec-Fetch-Site": "same-origin" },
    {},
  ];
  for (const headers of counted) await expect(open(headers)).resolves.toBeUndefined();
  for (let count = counted.length; count < LIMIT; count += 1) await open({});
  await expect(open({})).rejects.toMatchObject({ code: "rate_limited" });
});
