import { readFileSync } from "node:fs";
import { get } from "node:https";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { docker, SERVICES, Stack, STACK_HOOK_MS, type Service } from "./support/stack";

const WAIT = { timeout: 300_000, interval: 1_000 };
const MARKER = "marker-owner";
const MB = 1024 * 1024;
const WEB_PORT = 3000;

const stack = new Stack();
beforeAll(() => stack.start(), STACK_HOOK_MS);
afterAll(() => stack.remove(), STACK_HOOK_MS);

/** The names of the variables that have a value in a container, and all of its values. */
async function environmentOf(service: Service) {
  const pairs = (await stack.inspect(service)).Config.Env.map((pair) => {
    const [name = "", ...value] = pair.split("=");
    return [name, value.join("=")] as const;
  });
  return {
    names: pairs.filter(([, value]) => value !== "").map(([name]) => name),
    text: pairs.map(([, value]) => value).join("\n"),
  };
}

/** Asks through the published port of the proxy, and trusts only Caddy's own authority. */
async function askProxy(path: string): Promise<{ status: number | undefined; body: string }> {
  const ca = await stack.proxyAuthority();
  return new Promise((resolve, reject) => {
    const outgoing = get(new URL(path, stack.appUrl), { ca, agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8").on("data", (text: string) => (body += text));
      response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    outgoing.on("error", reject);
  });
}

test("compose.test.yaml starts proxy, web, worker, migrate, db and the fake GitHub", async () => {
  await vi.waitFor(async () => {
    const answer = await askProxy("/readyz");
    expect(answer).toEqual({ status: 200, body: '{"status":"ok"}' });
  }, WAIT);
  await vi.waitFor(async () => {
    const web = JSON.parse(
      await docker("inspect", "--format", "{{json .State.Health}}", await idOf("web")),
    ) as { Status: string };
    expect(web.Status).toBe("healthy");
  }, WAIT);

  for (const service of ["proxy", "web", "db", "fake-github"] as const) {
    expect((await stack.inspect(service)).State.Status, service).toBe("running");
  }
  expect((await stack.inspect("migrate")).State).toMatchObject({ Status: "exited", ExitCode: 0 });
  expect(await stack.logs("migrate")).toContain("Applied 0001_roles");
});

test("worker works at its first start, and says so only inside its container", async () => {
  const ask = `fetch("http://127.0.0.1:9464/healthz")
    .then(async (answer) => console.log(answer.status, await answer.text()), () => process.exit(1))`;
  // `standby` until it has held the lock for 15 seconds.
  await vi.waitFor(async () => {
    const answer = await stack.exec("worker", ["node", "-e", ask]);
    expect(answer.trim()).toBe('200 {"status":"ok"}');
  }, WAIT);

  const format = "{{.State.Status}} {{.RestartCount}} {{json .NetworkSettings.Ports}}";
  const state = await docker("inspect", "--format", format, await idOf("worker"));
  const [status, restarts, ports = ""] = state.trim().split(" ");
  expect([status, restarts]).toEqual(["running", "0"]);
  // An exposed port that is not published has the value null.
  expect(Object.values(JSON.parse(ports) as Record<string, unknown>).filter(Boolean)).toEqual([]);
});

/** What Docker says after its own checks. `null` without a health check. */
const healthOf = async (container: string) => {
  const health = await docker("inspect", "--format", "{{json .State.Health}}", container);
  return JSON.parse(health) as { Status: string } | null;
};

test("worker becomes healthy, and so does a standby", async () => {
  await vi.waitFor(async () => {
    expect((await healthOf(await idOf("worker")))?.Status).toBe("healthy");
  }, WAIT);

  // A second container of the same service. The lock is taken, so it can only stand by.
  const run = ["run", "--rm", "--detach", "--no-deps", "worker"];
  const standby = (await stack.compose(run)).trim();
  try {
    await vi.waitFor(async () => {
      expect((await healthOf(standby))?.Status).toBe("healthy");
    }, WAIT);
    const ask = `fetch("http://127.0.0.1:9464/healthz")
      .then(async (answer) => console.log(answer.status, await answer.text()))`;
    const answer = await docker("exec", standby, "node", "-e", ask);
    expect(answer.trim()).toBe('200 {"status":"standby"}');
  } finally {
    await docker("rm", "--force", standby);
  }
});

const idOf = async (service: Service) =>
  (await stack.compose(["ps", "--all", "--quiet", service])).trim();

test("the fake GitHub answers under the names that web and worker use", async () => {
  const ask = (address: string) =>
    `fetch("${address}").then((answer) => console.log(answer.status), () => process.exit(1))`;
  await vi.waitFor(async () => {
    const own = await stack.exec("web", ["node", "-e", ask("http://localhost:4010/zen-missing")]);
    expect(Number(own)).toBeGreaterThanOrEqual(400);
  }, WAIT);
  // Not the running worker but a new container of the same service asks, with the same network and names.
  const command = ["run", "--rm", "--no-deps", "worker", "node", "-e"];
  for (const port of [4010, 4012, 4013, 4014]) {
    const status = await stack.compose([...command, ask(`http://github.test:${port}/missing`)]);
    expect(Number(status), String(port)).toBeGreaterThanOrEqual(400);
    // 421 is the answer of the control port to a name that it does not know.
    expect(Number(status), String(port)).not.toBe(421);
  }
});

describe("ports", () => {
  /** From the settings of the container, because one that has ended shows no port that is in use. */
  const publishedPorts = async (service: Service) =>
    Object.values((await stack.inspect(service)).HostConfig.PortBindings ?? {}).flat();

  test("db and worker publish no port", async () => {
    for (const service of ["db", "worker", "migrate"] as const) {
      expect(await publishedPorts(service), service).toEqual([]);
    }
  });

  test("compose.yaml publishes only the proxy, and web only on the loopback address without it", () => {
    const publishedBy = async (...files: string[]) => {
      const args = files.flatMap((file) => ["--file", file]);
      const config = await docker(
        "compose",
        "--env-file",
        ".env.example",
        ...args,
        "config",
        "--format",
        "json",
      );
      const { services } = JSON.parse(config) as {
        services: Record<string, { ports?: { host_ip?: string; published: string }[] }>;
      };
      return Object.entries(services).flatMap(([name, { ports = [] }]) =>
        ports.map((port) => `${name} ${port.host_ip ?? "*"}:${port.published}`),
      );
    };
    return Promise.all([
      expect(publishedBy("compose.yaml")).resolves.toEqual(["proxy *:80", "proxy *:443"]),
      expect(
        publishedBy("compose.yaml", "ops/compose/no-proxy.yaml").then((ports) =>
          ports.filter((port) => !port.startsWith("proxy")),
        ),
      ).resolves.toEqual(["web 127.0.0.1:3000"]),
    ]);
  });

  test("the test stack is reachable from this machine only", async () => {
    const ports = (await Promise.all(SERVICES.map(publishedPorts))).flat();
    expect(ports.map(({ HostIp }) => HostIp)).toEqual(["127.0.0.1", "127.0.0.1", "127.0.0.1"]);
  });

  test("web listens on the loopback address in the environment test, and on every one in production", async () => {
    const listening = `
      const port = ":" + (${WEB_PORT}).toString(16).toUpperCase().padStart(4, "0");
      const lines = ["tcp", "tcp6"].flatMap((name) =>
        require("node:fs").readFileSync("/proc/net/" + name, "utf8").trim().split("\\n").slice(1));
      const open = lines.map((line) => line.trim().split(/\\s+/)).filter((line) => line[3] === "0A");
      console.log(open.map((line) => line[1]).filter((address) => address.endsWith(port)).join());`;
    const hexPort = WEB_PORT.toString(16).toUpperCase().padStart(4, "0");
    expect((await stack.exec("web", ["node", "-e", listening])).trim()).toBe(`0100007F:${hexPort}`);

    const command = (
      await docker("image", "inspect", "--format", "{{json .Config.Cmd}}", `${stack.project}-app`)
    ).trim();
    const script = (JSON.parse(command) as string[]).at(-1) ?? "";
    const addressFor = async (environment: string) =>
      stack.exec("web", ["sh", "-c", script.replace("exec node", "echo")], {
        env: { DEVBOARD_ENV: environment },
      });
    expect(await addressFor("production")).toMatch(/-H 0\.0\.0\.0\s*$/);
    expect(await addressFor("")).toMatch(/-H 0\.0\.0\.0\s*$/);
    expect(await addressFor("development")).toMatch(/-H 127\.0\.0\.1\s*$/);
  });
});

describe("containers", () => {
  test("containers are read-only and drop capabilities", async () => {
    for (const service of SERVICES) {
      const { HostConfig, Config } = await stack.inspect(service);
      expect(HostConfig, service).toMatchObject({
        ReadonlyRootfs: true,
        Privileged: false,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
      });
      expect(HostConfig.CapAdd ?? [], service).toEqual([]);
      expect(HostConfig.Ulimits, service).toContainEqual({ Name: "core", Hard: 0, Soft: 0 });
      expect(Config.User, service).not.toMatch(/^(0|root)?(:|$)/);
    }
  });

  test("the running processes have no rights and cannot write to the image", async () => {
    for (const service of ["proxy", "web", "db", "fake-github"] as const) {
      const status = await stack.exec(service, ["cat", "/proc/1/status"]);
      expect(status, service).toMatch(/^Uid:\s+[1-9]/m);
      expect(status, service).toMatch(/^CapEff:\s+0+$/m);
      expect(status, service).toMatch(/^CapBnd:\s+0+$/m);
      expect(status, service).toMatch(/^NoNewPrivs:\s+1$/m);
      const write = stack.exec(service, ["sh", "-c", "touch /etc/changed 2>&1 || echo refused"]);
      await expect(write, service).resolves.toContain("refused");
    }
  });

  test("every image but DevBoard's own is pinned by digest", () => {
    const images = readFileSync("compose.yaml", "utf8").match(/(?<=image: ).+/g) ?? [];
    expect(images.filter((image) => !/@sha256:[\da-f]{64}$/.test(image))).toEqual([
      "${COMPOSE_PROJECT_NAME:-devboard}-app",
    ]);
    const bases = readFileSync("Dockerfile", "utf8").match(/(?<=^FROM )\S+/gm) ?? [];
    expect(bases[0]).toMatch(/^node:[\d.]+-alpine@sha256:[\da-f]{64}$/);
    expect(new Set(bases.slice(1))).toEqual(new Set(["base", "packages"]));
  });
});

describe("secrets", () => {
  test("web has neither the App key nor APP_ENCRYPTION_KEY", async () => {
    const { names, text } = await environmentOf("web");
    expect(names).toContain("DATABASE_URL");
    expect(names.filter((name) => /APP_KEY|ENCRYPTION_KEY|MIGRATION/.test(name))).toEqual([]);
    expect(text).not.toContain(stack.encryptionKey);
    expect(text).not.toContain(stack.ownerPassword);
    const { Mounts } = await stack.inspect("web");
    expect(Mounts.filter(({ Destination }) => Destination.includes("key"))).toEqual([]);
    const process = await stack.exec("web", ["cat", "/proc/1/environ"]);
    expect(process).not.toMatch(/ENCRYPTION_KEY|APP_KEY/);
  });

  test("each other service holds only its own secrets", async () => {
    const holdersOf = async (secret: string) => {
      const texts = await Promise.all(
        SERVICES.map(async (service) => ({ service, ...(await environmentOf(service)) })),
      );
      return texts.filter(({ text }) => text.includes(secret)).map(({ service }) => service);
    };
    expect(await holdersOf(stack.ownerPassword)).toEqual(["db", "migrate"]);
    expect(await holdersOf(stack.runtimePassword)).toEqual(["db", "web", "worker"]);
    expect(await holdersOf(stack.encryptionKey)).toEqual(["worker"]);
    expect(await holdersOf("fake-client-secret")).toEqual(["web"]);
  });

  test("web, worker and migrate share one image", async () => {
    const label = `label=com.docker.compose.project=${stack.project}`;
    const images = await docker("image", "ls", "--quiet", "--no-trunc", "--filter", label);
    expect(images.trim().split("\n")).toHaveLength(1);
    const used = await Promise.all(
      (["web", "worker", "migrate"] as const).map(
        async (name) => (await stack.inspect(name)).Image,
      ),
    );
    expect(used).toEqual([images.trim(), images.trim(), images.trim()]);
  });

  test("web does not start without the file that refuses upgrades", async () => {
    const image = `${stack.project}-app`;
    const hidden = ["--tmpfs", "/app/platform"];
    await expect(docker("run", "--rm", "--network", "none", ...hidden, image)).rejects.toThrow(
      /ERR_MODULE_NOT_FOUND[^]*no-upgrades/,
    );
  });

  test("the image holds the build and nothing else of the repository", async () => {
    const list = (folder: string, ...options: string[]) =>
      stack.exec("web", ["find", folder, ...options]).then((text) => text.trim().split("\n"));
    expect((await list("/app", "-mindepth", "1", "-maxdepth", "1")).sort()).toEqual([
      "/app/.next",
      "/app/db",
      "/app/dist",
      "/app/next.config.mjs",
      "/app/node_modules",
      "/app/package.json",
      "/app/platform",
    ]);
    expect(await list("/app/platform", "-type", "f")).toEqual([
      "/app/platform/http/no-upgrades.ts",
    ]);
    const own = await list(
      "/app",
      "-path",
      "/app/node_modules",
      "-prune",
      "-o",
      "-type",
      "f",
      "-print",
    );
    expect(own.length).toBeGreaterThan(10);
    const unwanted = /\.env|\.pem$|\.key$|\.git\/|\.test\.|\.md$|fake-github|\/(tests|docs)\//;
    expect(own.filter((file) => unwanted.test(file))).toEqual([]);
  });
});

describe("db", () => {
  /** Runs SQL as `web` would. PostgreSQL asks for no password at its socket, but it does at the name `db`. */
  const query = (role: string, password: string, sql: string) =>
    stack.exec(
      "db",
      ["psql", "--host", "db", "--username", role, "--dbname", "devboard", "-At", "-c", sql],
      { env: { PGPASSWORD: password } },
    );
  const asRuntime = (sql: string) => query("devboard_app", stack.runtimePassword, sql);
  const asOwner = (sql: string) => query("devboard_owner", stack.ownerPassword, sql);

  test("db logs no failed statement", async () => {
    const statements = [
      `SELECT '${MARKER}'::int`,
      `SELECT ${MARKER}`,
      `SELECT 1 FROM "${MARKER}"`,
      `DO $$ BEGIN RAISE EXCEPTION '${MARKER}'; END $$`,
      `SELECT pg_sleep(1.5), '${MARKER}'`,
    ];
    for (const sql of statements.slice(0, -1)) {
      await expect(asRuntime(sql), sql).rejects.toThrow();
    }
    await asRuntime(statements.at(-1) ?? "");

    const log = await stack.logs("db");
    expect(log).toContain("database system is ready to accept connections");
    expect(log).not.toContain(MARKER);
    expect(log).not.toMatch(/STATEMENT:|ERROR:|duration:/);
  });

  test("the passwords of the roles are in no log, also not as a hash", async () => {
    for (const service of SERVICES) {
      const log = await stack.logs(service);
      expect(log, service).not.toContain(stack.ownerPassword);
      expect(log, service).not.toContain(stack.runtimePassword);
      expect(log, service).not.toMatch(/SCRAM-SHA-256\$|PASSWORD '/i);
    }
  });

  test("the owner role is no superuser, and the runtime role cannot change the schema", async () => {
    const rights = "rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication";
    const roles = `SELECT rolname, ${rights} FROM pg_roles WHERE rolname LIKE 'devboard%' ORDER BY 1`;
    expect((await asOwner(roles)).trim().split("\n")).toEqual([
      "devboard_app|f|f|f|f|f",
      "devboard_owner|f|f|f|f|f",
    ]);
    await expect(asRuntime("CREATE TABLE refused (id int)")).rejects.toThrow("permission denied");
    await expect(query("devboard_app", "wrong", "SELECT 1")).rejects.toThrow(
      "authentication failed",
    );
  });

  test("db accepts every connection of web and worker, also of two of each", async () => {
    // web 10; worker 10, 4 for pg-boss and 1 for the lock. An update can run old and new side by side.
    const wanted = 2 * (10 + 10 + 4 + 1);
    const free = `SELECT current_setting('max_connections')::int
      - current_setting('superuser_reserved_connections')::int
      - current_setting('reserved_connections')::int`;
    expect(Number(await asRuntime(free))).toBeGreaterThanOrEqual(wanted);
  });

  test("data lies in the volume and db has no way out", async () => {
    const { Mounts } = await stack.inspect("db");
    expect(Mounts.map(({ Destination }) => Destination)).toContain("/var/lib/postgresql");
    expect(await stack.exec("db", ["cat", "/var/lib/postgresql/18/docker/PG_VERSION"])).toBe(
      "18\n",
    );
    const networks = await docker(
      "network",
      "ls",
      "--quiet",
      "--filter",
      `label=com.docker.compose.project=${stack.project}`,
      "--filter",
      "label=com.docker.compose.network=data",
    );
    const isInternal = await docker(
      "network",
      "inspect",
      "--format",
      "{{.Internal}}",
      networks.trim(),
    );
    expect(isInternal.trim()).toBe("true");
  });
});

describe("proxy", () => {
  interface Probe {
    readonly status: Record<
      "forged" | "allowed" | "tooLarge" | "longAnswer" | "failed",
      number | string
    >;
    readonly slowHeaderSeconds: number;
    readonly slowBodySeconds: number;
    readonly received: Record<
      string,
      { headers: Record<string, string>; bytes: number; isComplete: boolean }
    >;
  }
  let probe: Probe;
  let log: string;

  beforeAll(async () => {
    // A second Caddy with the same file. A recorder stands in the place of `web`.
    const caddy = "caddy run --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1";
    const second = stack.exec("proxy", ["sh", "-c", `${caddy} & echo $! > /tmp/pid; wait; true`], {
      env: { APP_URL: "https://localhost:8088", WEB_UPSTREAM: "127.0.0.1:3999" },
    });
    // Awaited below. If something fails before that, the first error is the one to show.
    second.catch(() => {});
    await vi.waitFor(
      () =>
        stack.exec("web", [
          "node",
          "-e",
          'require("node:net").connect(8088, "127.0.0.1").on("connect", () => process.exit(0))',
        ]),
      WAIT,
    );
    const script = readFileSync("tests/system/support/proxy-probe.mjs", "utf8");
    const run = ["node", "--input-type=module", "-", "8088", "3999"];
    probe = JSON.parse(
      await stack.exec("fake-github", run, {
        input: script,
        env: { PROXY_AUTHORITY: await stack.proxyAuthority() },
      }),
    ) as Probe;
    await stack.exec("proxy", ["sh", "-c", "kill $(cat /tmp/pid)"]);
    log = await second;
  });

  test("replaces a forged X-Forwarded-For", () => {
    expect(probe.status.forged).toBe(200);
    expect(probe.received["/forged"]?.headers["x-forwarded-for"]).toBe("127.0.0.1");
  });

  test("lets a webhook of 5 MB through and stops a larger chunked body", () => {
    expect(probe.status.allowed).toBe(200);
    expect(probe.received["/api/webhooks/github?allowed"]).toMatchObject({
      bytes: 5 * MB,
      isComplete: true,
    });

    expect(probe.status.tooLarge).toBe(413);
    const large = probe.received["/api/webhooks/github?large"];
    expect(large).toMatchObject({ isComplete: false });
    expect(large?.bytes).toBeLessThan(5.5 * MB);
  });

  test("ends connections with slow headers and slow bodies", () => {
    expect(probe.slowHeaderSeconds).toBeLessThan(20);
    // The limit is 10 seconds. The rest is for a busy machine.
    expect(probe.slowBodySeconds).toBeGreaterThan(9);
    expect(probe.slowBodySeconds).toBeLessThan(25);
    expect(probe.received["/slow-body"]).toMatchObject({ isComplete: false });
  });

  test("waits for the longest answer, which may take 30 seconds", () => {
    expect(probe.status.longAnswer).toBe(200);
  });

  test("logs an error without the address, the headers, the query and the referrer", () => {
    expect(probe.status.failed).toBe(502);
    expect(log).toContain("http.log.error");
    expect(log).not.toContain("marker");
    expect(log).not.toMatch(/"(uri|headers|request|remote_ip)"/);
  });
});

// Last, because it ends `worker`.
describe("the stop of worker", () => {
  test("worker has stop_grace_period 30s", async () => {
    const format = "{{.Config.StopTimeout}}";
    const seconds = await docker("inspect", "--format", format, await idOf("worker"));
    expect(seconds.trim()).toBe("30");
  });

  test("docker stop ends the worker with its own exit", async () => {
    const worker = await idOf("worker");
    const asSuperuser = (...statements: string[]) =>
      stack.exec("db", [
        ...["psql", "--username=postgres", "--dbname=devboard", "-At"],
        ...statements.flatMap((statement) => ["-c", statement]),
      ]);
    // pg-boss waits for this lock, so the stop takes the longest time that it may take: 28 seconds.
    const holder = asSuperuser(
      "SET application_name = 'holder'",
      "BEGIN",
      "LOCK TABLE pgboss.job IN ACCESS EXCLUSIVE MODE",
      "SELECT pg_sleep(600)",
    );
    holder.catch(() => {}); // It is ended below.
    try {
      await vi.waitFor(async () => {
        const waiting = `SELECT count(*) FROM pg_stat_activity
          WHERE usename = 'devboard_app' AND wait_event_type = 'Lock'`;
        expect(Number(await asSuperuser(waiting))).toBeGreaterThan(0);
      }, WAIT);
      await docker("stop", worker);
    } finally {
      await asSuperuser(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'holder'",
      );
    }

    const state = await docker("inspect", "--format", "{{json .State}}", worker);
    // 137 would be the SIGKILL of Docker.
    expect(JSON.parse(state)).toMatchObject({ Status: "exited", ExitCode: 1 });
    expect(await stack.logs("worker")).toContain("the worker did not stop in time");
  });
});
