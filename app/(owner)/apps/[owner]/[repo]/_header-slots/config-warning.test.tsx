import { beforeEach, expect, test, vi } from "vitest";
import { readConfigWarning } from "@/features/repo-content/application";
import { ConfigWarningAlert } from "@/features/repo-content/ui/config-warning";
import { logger } from "@/platform/logging";
import { ConfigWarning } from "./config-warning";

vi.mock("@/features/repo-content/application", () => ({ readConfigWarning: vi.fn() }));
vi.mock("@/platform/logging", () => ({ logger: { error: vi.fn() } }));
const read = vi.mocked(readConfigWarning);
beforeEach(() => void vi.clearAllMocks());

test("shows what is wrong in the file of this app, and nothing for a valid one", async () => {
  const warning = { code: "invalid_link", line: 3 } as const;
  read.mockResolvedValueOnce(warning).mockResolvedValueOnce(null);
  expect(await ConfigWarning({ appId: "app-1" })).toEqual(<ConfigWarningAlert warning={warning} />);
  expect(read).toHaveBeenLastCalledWith("app-1");
  expect(await ConfigWarning({ appId: "app-2" })).toBeNull();
});

test("the header stays if the warning cannot be read, and the log says so", async () => {
  const cause = new Error("no database");
  read.mockRejectedValueOnce(cause);
  expect(await ConfigWarning({ appId: "app-1" })).toBeNull();
  expect(logger.error).toHaveBeenCalledWith(expect.any(String), { appId: "app-1" }, cause);
});
