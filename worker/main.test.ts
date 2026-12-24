import { afterEach, expect, test, vi } from "vitest";
import { getConfig } from "@/platform/config";
import { openDatabase } from "@/platform/db";
import { connectionOptions } from "@/platform/db/address";
import { startLogging } from "@/platform/logging";
import { loadAppKey } from "@/platform/seal";
import { runWorker } from "./run";

/* The real entry point runs in tests/integration/worker-start.test.ts. Here are its connections. */

vi.mock("@/platform/config", () => ({ getConfig: vi.fn() }));
vi.mock("@/platform/db", () => ({ openDatabase: vi.fn() }));
vi.mock("@/platform/db/address", () => ({ connectionOptions: vi.fn() }));
vi.mock("@/platform/seal", () => ({ loadAppKey: vi.fn() }));
vi.mock("./run", () => ({ runWorker: vi.fn() }));
vi.mock("@/platform/logging", () => ({
  startLogging: vi.fn(),
  startStep: (step: () => unknown) => step(),
}));

afterEach(() => {
  vi.resetModules();
});

test.each(["SIGTERM", "SIGINT"])(
  "%s stops the worker, and the exit code is its own",
  async (name) => {
    const listen = vi.spyOn(process, "on").mockReturnThis();
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
    const config = { environment: "test", databaseUrl: "postgres://db.test/devboard" };
    vi.mocked(getConfig).mockReturnValue(config);
    vi.mocked(openDatabase).mockReturnValue("database" as never);
    vi.mocked(connectionOptions).mockReturnValue({ host: "db.test" });
    vi.mocked(loadAppKey).mockReturnValue("key" as never);

    await import("./main");
    expect(vi.mocked(startLogging).mock.calls).toEqual([["worker"]]);
    expect(vi.mocked(connectionOptions).mock.calls).toEqual([
      ["worker", "test", "postgres://db.test/devboard"],
    ]);
    const options = vi.mocked(runWorker).mock.lastCall?.[0];
    expect(options).toMatchObject({
      config,
      appKey: "key",
      database: "database",
      lockConnection: { host: "db.test" },
    });

    expect(options?.signal.aborted).toBe(false);
    const listener = listen.mock.calls.find(([event]) => event === name)?.[1] as () => void;
    listener();
    listener();
    expect(options?.signal.aborted).toBe(true);
    options?.exit(3);
    expect(exit.mock.calls).toEqual([[3]]);
  },
);
