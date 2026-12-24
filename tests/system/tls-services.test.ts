import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { docker, Stack, STACK_HOOK_MS, type Service } from "./support/stack";

/* `migrate`, the refusal of a client without TLS, and the certificates themselves are in tls.test.ts. */

const WAIT = { timeout: 300_000, interval: 1_000 };
const MODERN = ["TLSv1.2", "TLSv1.3"];
const FOREIGN = "/tmp/foreign.crt";

const stack = new Stack();
beforeAll(() => stack.start(), STACK_HOOK_MS);
afterAll(() => stack.remove(), STACK_HOOK_MS);

interface Connection {
  readonly address: string;
  /** Whether it holds the lock of the one worker (ADR-0004). */
  readonly isLock: boolean;
  /** `none` without TLS. */
  readonly version: string;
}

/** Every connection to `db` that comes from another container, seen by the superuser inside it. */
async function connections(): Promise<Connection[]> {
  const sql = `
    SELECT json_agg(json_build_object(
      'address', host(client_addr),
      'isLock', EXISTS (
        SELECT 1 FROM pg_locks WHERE pg_locks.pid = activity.pid AND locktype = 'advisory' AND granted),
      'version', CASE WHEN ssl THEN version ELSE 'none' END))
    FROM pg_stat_activity activity JOIN pg_stat_ssl USING (pid) WHERE client_addr IS NOT NULL`;
  const command = ["psql", "--username=postgres", "--dbname=devboard", "-At", "-c", sql];
  return JSON.parse((await stack.exec("db", command)).trim() || "[]") as Connection[];
}

/** The addresses of the running container. Both services use the same role, so only these tell them apart. */
async function addressesOf(service: Service): Promise<string[]> {
  const id = (await stack.compose(["ps", "--quiet", service])).trim();
  const format = "{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}";
  return (await docker("inspect", "--format", format, id)).split("\n").filter(Boolean);
}

test("each connection of web and worker, the lock connection included, is TLS 1.2 or higher in pg_stat_ssl", async () => {
  const [web, worker] = await Promise.all([addressesOf("web"), addressesOf("worker")]);
  const readyz = 'fetch("http://127.0.0.1:3000/readyz").then(({ status }) => console.log(status))';

  // Not one look but several, because a pool opens connections when it needs them.
  const seen: Connection[] = [];
  await vi.waitFor(async () => {
    expect((await stack.exec("web", ["node", "-e", readyz])).trim()).toBe("200");
    seen.push(...(await connections()));
    const of = (addresses: readonly string[]) =>
      seen.filter(({ address }) => addresses.includes(address));
    expect(of(web), "web").not.toEqual([]);
    expect(
      of(worker).filter(({ isLock }) => isLock),
      "lock of worker",
    ).not.toEqual([]);
    expect(
      of(worker).filter(({ isLock }) => !isLock),
      "pool of worker",
    ).not.toEqual([]);
  }, WAIT);

  expect(seen.filter(({ version }) => !MODERN.includes(version))).toEqual([]);
  // Nobody else is connected, so none was left out.
  const known = [...web, ...worker];
  expect(seen.filter(({ address }) => !known.includes(address))).toEqual([]);
});

test("worker does not start when the certificate of db is from another authority", async () => {
  // The script of the real authority makes it, so only the key differs.
  const other = await stack.exec("db", [
    "bash",
    "-euc",
    "mkdir -p /tmp/foreign/public; cd /tmp/foreign; /etc/devboard/certificates.sh start keys public; cat public/ca.crt",
  ]);
  // The limit ends a worker that did start, so that the test fails and does not hang.
  const start = `printf %s "$OTHER" > ${FOREIGN} && exec timeout 120 node --conditions=react-server dist/worker/main.js`;
  const command = ["--env", "OTHER", "worker", "sh", "-c", start];
  const query = `sslmode=verify-full&sslrootcert=${FOREIGN}`;
  const running = stack.compose(["run", "--rm", "--no-deps", ...command], {
    env: {
      OTHER: other,
      DATABASE_URL: `postgres://devboard_app:${stack.runtimePassword}@db:5432/devboard?${query}`,
    },
  });
  const output = await running.then(
    () => "It ended with 0.",
    (error: unknown) => String(error),
  );
  expect(output).toContain("the worker did not start");
  expect(output).toMatch(/CERT_SIGNATURE_FAILURE|UNABLE_TO_VERIFY_LEAF_SIGNATURE/);
  expect(output).not.toContain("the worker holds the lock");
});
