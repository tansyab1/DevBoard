import { get } from "node:https";
import { setTimeout as sleep } from "node:timers/promises";
import { Stack, type CommandOptions } from "@/tests/system/support/stack";

/** `loadFixture()` writes only to a database whose name starts with `test_`. */
const DATABASE = "test_load";
const OVERLAYS = [
  // Refuses connections of `web` and `worker` to outside hosts.
  "tests/e2e/support/compose.browser.yaml",
  "tests/load/support/compose.load.yaml",
];
const READY_MS = 300_000;
const POLL_MS = 500;

/** A stack of its own for one measurement, on the loopback address and free ports. */
export class LoadStack extends Stack {
  constructor() {
    super(OVERLAYS);
  }

  /** The same addresses as in `Stack`, with the name of the database that the fixture accepts. */
  override compose(command: readonly string[], options: CommandOptions = {}): Promise<string> {
    const address = (role: string, password: string) =>
      `postgres://${role}:${password}@db:5432/${DATABASE}?sslmode=verify-full&sslrootcert=/run/db-authority/ca.crt`;
    return super.compose(command, {
      ...options,
      env: {
        DATABASE_URL: address("devboard_app", this.runtimePassword),
        DATABASE_MIGRATION_URL: address("devboard_owner", this.ownerPassword),
        ...options.env,
      },
    });
  }

  /** Starts it and waits until DevBoard answers. */
  override async start(): Promise<void> {
    await super.start();
    const end = Date.now() + READY_MS;
    let status = await this.#status("/readyz");
    while (status !== 200) {
      if (Date.now() > end) throw new Error(`The stack is not ready: ${status}`);
      await sleep(POLL_MS);
      status = await this.#status("/readyz");
    }
  }

  /**
   * 200 apps with 20,000 issues and pull requests (tests/load/fixture.ts), or the first ones of them. Only
   * before a sign-in.
   */
  loadFixture(apps?: number): Promise<string> {
    const env: Record<string, string> = apps === undefined ? {} : { LOAD_APPS: String(apps) };
    return this.compose(["run", "--rm", "--no-TTY", "--no-deps", "load-fixture"], { env });
  }

  /** The authority of the certificate is not known yet, and this reads nothing but a status. */
  #status(path: string): Promise<number | string> {
    return new Promise((resolve) => {
      get(`${this.appUrl}${path}`, { rejectUnauthorized: false, agent: false }, (answer) => {
        answer.resume();
        resolve(answer.statusCode ?? 0);
      }).on("error", (error) => resolve(error.message));
    });
  }
}
