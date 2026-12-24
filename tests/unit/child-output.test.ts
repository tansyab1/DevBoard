import { spawn } from "node:child_process";
import { expect, test } from "vitest";
import { watchOutput } from "../helpers/child-output";

const run = (code: string) => watchOutput(spawn(process.execPath, ["-e", code]));
const LIMIT_MS = 20_000;

test(
  "waits for a line that comes later than one second",
  async () => {
    const { until, exited } = run(`setTimeout(() => console.log("address 42"), 1_500)`);
    expect(await until((text) => /address (\d+)/.exec(text)?.[1])).toBe("42");
    expect(await exited).toBe(0);
  },
  LIMIT_MS,
);

test(
  "joins a line that comes in parts, and reads both streams",
  async () => {
    const { until } = run(
      `process.stderr.write("addr"); setTimeout(() => process.stderr.write("ess 42\\n"), 50)`,
    );
    expect(await until((text) => text.includes("address 42"))).toBe(true);
  },
  LIMIT_MS,
);

test(
  "finds what is there already, also after the end",
  async () => {
    const { until, exited, output } = run(`console.log("ready")`);
    await exited;
    await until(() => output().includes("ready"));
    expect(await until((text) => text.includes("ready"))).toBe(true);
  },
  LIMIT_MS,
);

test(
  "fails at once with the output when the process ends first",
  async () => {
    const { until } = run(`console.error("port is taken"); process.exitCode = 3`);
    const failure = until((text) => text.includes("address"));
    await expect(failure).rejects.toThrow(/ended with 3 .*port is taken/s);
    await expect(until((text) => text.includes("address"))).rejects.toThrow("port is taken");
  },
  LIMIT_MS,
);

test(
  "fails when the search itself throws",
  async () => {
    const { until } = run(`console.log("{")`);
    const parse = until((text) => text && (JSON.parse(text) as unknown));
    await expect(parse).rejects.toThrow("could not read the output");
  },
  LIMIT_MS,
);
