import { expect, test, vi } from "vitest";
import { stubWebSettings } from "@/tests/integration/support/web";
import { DELETE } from "./route";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn() }));
vi.mock("@/platform/db", () => ({ getWebDatabase }));
// Lets everybody in. tests/integration/sign-out.test.ts has the real one.
vi.mock("@/app/api/_route/guards/owner", () => ({ checkOwner: () => Promise.resolve() }));

test("without a session cookie nothing is ended, whatever the owner check says", async () => {
  stubWebSettings();

  const answer = await DELETE(
    new Request("https://devboard.test/api/v1/session", {
      method: "DELETE",
      headers: { "Sec-Fetch-Site": "same-origin" },
    }),
    { params: Promise.resolve({}) },
  );

  expect(answer.status).toBe(401);
  expect(answer.headers.get("set-cookie")).toBeNull();
  expect(getWebDatabase).not.toHaveBeenCalled();
});
