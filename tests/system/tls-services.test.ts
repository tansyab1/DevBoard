import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { scripts } from "@/package.json";
import { lookAtConnections, undecided, unexpected, type Connection } from "./support/connections";
import { docker, Stack, STACK_HOOK_MS, type Service } from "./support/stack";

/* `migrate`, the refusal of a client without TLS, and the certificates themselves are in tls.test.ts. */

const WAIT = { timeout: 300_000, interval: 1_000 };
const FOREIGN = "/tmp/foreign.crt";

const stack = new Stack();
beforeAll(() => stack.start(), STACK_HOOK_MS);
afterAll(() => stack.remove(), STACK_HOOK_MS);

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
    const looks = await lookAtConnections(stack);
    seen.push(...looks.flat());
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
    expect(undecided(looks.at(-1) ?? []), "still logging in").toEqual([]);
  }, WAIT);

  // Nobody else is connected, so none was left out.
  expect(unexpected(seen, [...web, ...worker])).toEqual([]);
});

describe("what the test above accepts", () => {
  const [web, health] = ["172.18.0.3", "127.0.0.1"];
  const good = { id: "1", address: web, isLoggedIn: true, isLock: false, version: "TLSv1.3" };
  const starting = { ...good, isLoggedIn: false, version: "none" };

  test.each<[string, Connection[]]>([
    ["a login with TLS", [good]],
    ["a login with TLS that an earlier look saw half done", [starting, good]],
    ["the health check inside db, which never logs in", [{ ...starting, address: health }]],
  ])("%s", (_, seen) => {
    expect(unexpected(seen, [web])).toEqual([]);
  });

  test.each<[string, Connection]>([
    ["a login without TLS", { ...good, version: "none" }],
    ["a login with TLS 1.1", { ...good, version: "TLSv1.1" }],
    ["another container that never logged in", starting],
    ["a login without TLS inside db", { ...good, address: health, version: "none" }],
    ["a login with TLS inside db", { ...good, address: health }],
    ["an unknown address with TLS", { ...good, address: "172.18.0.9" }],
    ["an unknown address that never logged in", { ...starting, address: "172.18.0.9" }],
    ["another loopback address that never logged in", { ...starting, address: "::1" }],
  ])("not %s", (_, connection) => {
    // One good connection does not hide it.
    expect(unexpected([{ ...good, id: "2" }, connection], [web])).toEqual([connection]);
  });
});

test("worker does not start when the certificate of db is from another authority", async () => {
  // The script of the real authority makes it, so only the key differs.
  const other = await stack.exec("db", [
    "bash",
    "-euc",
    "mkdir -p /tmp/foreign/public; cd /tmp/foreign; /etc/devboard/certificates.sh start keys public; cat public/ca.crt",
  ]);
  // The limit ends a worker that did start, so that the test fails and does not hang.
  const start = `printf %s "$OTHER" > ${FOREIGN} && exec timeout 120 ${scripts["start:worker"]}`;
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
