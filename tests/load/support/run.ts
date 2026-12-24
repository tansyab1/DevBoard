import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { instanceOf, k6Command, loadFilesIn } from "./load-files";
import { LoadStack } from "./load-stack";

/*
 * `pnpm test:load` runs every load test of tests/load/, `pnpm test:load <file>` only that one, and
 * `pnpm test:load --prove` shows with two seeded tests that the harness lets a good result pass and a
 * broken limit fail. No address can be given: each load test gets a stack of its own.
 */

const FOLDER = fileURLToPath(new URL("..", import.meta.url));
/** What k6 ends with when a limit of the test is broken. */
const LIMIT_BROKEN = /ended with 99:/;

const say = (text: string) => process.stdout.write(`${text}\n`);

async function withStack(measureOn: (stack: LoadStack) => Promise<void>): Promise<void> {
  const stack = new LoadStack();
  try {
    say(`Starting a stack of its own (${stack.project})`);
    await stack.start();
    await measureOn(stack);
  } finally {
    await stack.remove();
  }
}

/** Whether every limit held. Any other failure throws. */
async function measure(
  stack: LoadStack,
  file: string,
): Promise<{ passed: boolean; output: string }> {
  const command = ["run", "--rm", "--no-TTY", "--no-deps", "k6", ...k6Command(file)];
  try {
    return { passed: true, output: await stack.compose(command) };
  } catch (error) {
    const output = String(error);
    if (!LIMIT_BROKEN.test(output)) throw error;
    return { passed: false, output };
  }
}

async function measureAll(files: readonly string[]): Promise<boolean> {
  const broken: string[] = [];
  for (const file of files) {
    await withStack(async (stack) => {
      const instance = instanceOf(readFileSync(join(FOLDER, file), "utf8"));
      say(`${file}: ${instance === "fixture" ? (await stack.loadFixture()).trim() : "empty"}`);
      const { passed, output } = await measure(stack, file);
      say(output);
      if (!passed) broken.push(file);
    });
  }
  say(broken.length > 0 ? `A limit is broken: ${broken.join(", ")}` : "Every limit holds.");
  return broken.length === 0;
}

async function prove(): Promise<boolean> {
  let isProved = false;
  await withStack(async (stack) => {
    say((await stack.loadFixture()).trim());
    const good = await measure(stack, "support/seeded/within-limits.ts");
    say(good.output);
    const slow = await measure(stack, "support/seeded/too-slow.ts");
    say(slow.output);
    const brokenLimits = slow.output.split("\n").filter((line) => line.includes("✗"));
    const isOnlySlow = brokenLimits.length === 1 && brokenLimits[0]?.includes("p(95)<300");
    isProved = good.passed && !slow.passed && isOnlySlow === true;
  });
  say(isProved ? "The harness works." : "The harness does not tell good from bad.");
  return isProved;
}

const [first, ...rest] = process.argv.slice(2).filter((argument) => argument !== "--");
const hasPassed =
  first === "--prove"
    ? await prove()
    : await measureAll(loadFilesIn(FOLDER, first === undefined ? [] : [first, ...rest]));
if (!hasPassed) process.exitCode = 1;
