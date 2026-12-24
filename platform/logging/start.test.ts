import { beforeEach, describe, expect, test, vi } from "vitest";
import { ConfigError, getConfig } from "@/platform/config";
import { register } from "@/instrumentation";
import { checkDatabaseAddress } from "@/platform/db/address";
import { guardOutput } from "./console-guard";
import { logger, setLogLevel } from "./logger";
import { startLogging, startStep } from "./start";

vi.mock("./console-guard", () => ({ guardOutput: vi.fn() }));
vi.mock("./logger", () => ({ logger: { fatal: vi.fn() }, setLogLevel: vi.fn() }));
vi.mock("@/platform/db/address", () => ({ checkDatabaseAddress: vi.fn() }));
vi.mock("@/platform/config", async (original) => ({
  ...(await original<object>()),
  getConfig: vi.fn(() => ({ logLevel: "warn" })),
}));

const exit = () => vi.spyOn(process, "exit").mockReturnValue(undefined as never);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("startLogging", () => {
  test.each([
    ["web", false],
    ["worker", true],
  ] as const)("guards the output of %s and sets its level", (name, exitOnCrash) => {
    startLogging(name);
    expect(guardOutput).toHaveBeenCalledExactlyOnceWith(logger, { exitOnCrash });
    expect(getConfig).toHaveBeenCalledExactlyOnceWith(name);
    expect(setLogLevel).toHaveBeenCalledExactlyOnceWith("warn");
  });

  test("prints a ConfigError and ends the process with 1", () => {
    const ended = exit();
    const error = new ConfigError("web", [{ variable: "APP_URL", reason: "is missing" }]);
    vi.mocked(getConfig).mockImplementationOnce(() => {
      throw error;
    });

    startLogging("web");

    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith("the process did not start", {
      reason: "Wrong configuration of web:\n- APP_URL is missing",
    });
    expect(ended).toHaveBeenCalledExactlyOnceWith(1);
    expect(setLogLevel).not.toHaveBeenCalled();
  });

  test("passes any other error to the serialiser and ends the process with 1", () => {
    const ended = exit();
    const error = new Error("marker");
    vi.mocked(getConfig).mockImplementationOnce(() => {
      throw error;
    });

    startLogging("web");

    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith("the process did not start", {}, error);
    expect(ended).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe("startStep", () => {
  test("runs a step and lets the process go on", () => {
    const ended = exit();
    const step = vi.fn();
    startStep(step);
    expect(step).toHaveBeenCalledOnce();
    expect(ended).not.toHaveBeenCalled();
  });

  test("prints the ConfigError of a step and ends the process with 1", () => {
    const ended = exit();
    startStep(() => {
      throw new ConfigError("web", [{ variable: "DATABASE_URL", reason: "is wrong" }]);
    });
    expect(logger.fatal).toHaveBeenCalledExactlyOnceWith("the process did not start", {
      reason: "Wrong configuration of web:\n- DATABASE_URL is wrong",
    });
    expect(ended).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe("register", () => {
  test.each([
    ["nodejs", 1],
    ["edge", 0],
  ])(
    "in the runtime %s starts the logging and checks the database address %i times",
    async (runtime, times) => {
      vi.stubEnv("NEXT_RUNTIME", runtime);
      await register();
      expect(getConfig).toHaveBeenCalledTimes(times);
      expect(checkDatabaseAddress).toHaveBeenCalledTimes(times);
    },
  );

  test("ends the process with 1 when the database address is refused", async () => {
    const ended = exit();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.mocked(checkDatabaseAddress).mockImplementationOnce(() => {
      throw new ConfigError("web", [{ variable: "DATABASE_URL", reason: "is wrong" }]);
    });
    await register();
    expect(ended).toHaveBeenCalledExactlyOnceWith(1);
  });
});
