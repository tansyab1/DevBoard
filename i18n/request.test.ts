import { expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import request from "./request";

vi.mock("next-intl/server", () => ({ getRequestConfig: (config: unknown) => config }));

it("gives server components the whole catalogue in the format of the approved texts", async () => {
  await expect(request({ requestLocale: Promise.resolve(undefined) })).resolves.toMatchObject({
    locale: "en-GB",
    messages,
    timeZone: "UTC",
  });
});
