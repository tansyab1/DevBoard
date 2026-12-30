import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { connect as connectHttp2 } from "node:http2";
import { get } from "node:https";
import type { AddressInfo } from "node:net";
import { connect, createServer, type ConnectionOptions, type SecureVersion } from "node:tls";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { docker, SERVICES, Stack, STACK_HOOK_MS, type Service } from "./support/stack";

const WAIT = { timeout: 300_000, interval: 1_000 };
const DAY_MS = 86_400_000;
const KEYS = "/var/lib/postgresql/tls";
const AUTHORITY = "/run/db-authority/ca.crt";
const MODERN = ["TLSv1.2", "TLSv1.3"];
/** OpenSSL 3 speaks TLS 1.1 only at this level. Without it the client itself refuses to try. */
const OLD_CIPHERS = "DEFAULT@SECLEVEL=0";

const stack = new Stack();
beforeAll(() => stack.start(), STACK_HOOK_MS);
afterAll(() => stack.remove(), STACK_HOOK_MS);

/** Runs SQL as the superuser, through the socket inside `db`. */
const asSuperuser = (sql: string, name = "test") =>
  stack.exec("db", ["psql", "--username=postgres", "--dbname=devboard", "-At", "-c", sql], {
    env: { PGAPPNAME: name },
  });

const readyz = async () =>
  Number(
    await stack.exec("web", [
      "node",
      "-e",
      'fetch("http://127.0.0.1:3000/readyz").then((answer) => console.log(answer.status))',
    ]),
  );

/** Connects as a client that offers only the given versions, and gives the version or the error code. */
async function handshake(
  options: ConnectionOptions,
  minVersion: SecureVersion,
  maxVersion: SecureVersion,
): Promise<string | null | undefined> {
  const socket = connect({ host: "127.0.0.1", ...options, minVersion, maxVersion });
  try {
    await once(socket, "secureConnect");
    return socket.getProtocol();
  } catch (error) {
    return (error as { code?: string }).code;
  } finally {
    socket.destroy();
  }
}

describe("PostgreSQL", () => {
  test("web and migrate use TLS 1.2 or higher in pg_stat_ssl", async () => {
    const connections = async (role: string) => {
      const rows = await asSuperuser(
        `SELECT ssl, version FROM pg_stat_ssl JOIN pg_stat_activity USING (pid) WHERE usename = '${role}'`,
      );
      return rows.trim().split("\n").filter(Boolean);
    };
    const encrypted = MODERN.map((version) => `t|${version}`);

    const web = await vi.waitFor(async () => {
      expect(await readyz()).toBe(200);
      const found = await connections("devboard_app");
      expect(found).not.toEqual([]);
      return found;
    }, WAIT);
    expect(encrypted).toEqual(expect.arrayContaining(web));

    // `migrate` is connected only for a moment, so a lock makes it wait.
    const holder = asSuperuser(
      "BEGIN; LOCK TABLE migrations.applied; SELECT pg_sleep(600)",
      "holder",
    ).catch(() => "ended");
    const migrate = stack.compose(["run", "--rm", "--no-deps", "migrate"]);
    migrate.catch(() => {}); // Awaited below.
    try {
      const found = await vi.waitFor(async () => {
        const rows = await connections("devboard_owner");
        expect(rows).not.toEqual([]);
        return rows;
      }, WAIT);
      expect(encrypted).toEqual(expect.arrayContaining(found));
    } finally {
      await asSuperuser(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'holder'",
      );
      await holder;
    }
    expect(await migrate).toContain("Nothing to apply");
  });

  const connectAs = (host: string, tls: string) =>
    stack.exec(
      "db",
      ["psql", `host=${host} user=devboard_app dbname=devboard ${tls}`, "-At", "-c", "SELECT 'in'"],
      { env: { PGPASSWORD: stack.runtimePassword } },
    );
  const verified = `sslmode=verify-full sslrootcert=${AUTHORITY}`;

  test("a client without TLS is refused by db", async () => {
    for (const host of ["db", "127.0.0.1"]) {
      await expect(connectAs(host, "sslmode=disable"), host).rejects.toThrow("no encryption");
    }
    expect(await connectAs("db", verified)).toBe("in\n");
  });

  /** Asks for TLS at once, as PostgreSQL 17 and later allow, and gives the version or the error code. */
  const versionWith = async (version: SecureVersion) => {
    const options = {
      host: "db",
      port: 5432,
      servername: "db",
      ALPNProtocols: ["postgresql"],
      ciphers: OLD_CIPHERS,
      rejectUnauthorized: false,
      minVersion: version,
      maxVersion: version,
    };
    const script = `
      const socket = require("node:tls").connect(${JSON.stringify(options)});
      socket.on("secureConnect", () => { console.log(socket.getProtocol()); socket.destroy(); });
      socket.on("error", (error) => console.log(error.code));`;
    return (await stack.exec("web", ["node", "-e", script])).trim();
  };

  test("db accepts TLS 1.2 and 1.3, and refuses 1.1", async () => {
    expect(await versionWith("TLSv1.3")).toBe("TLSv1.3");
    expect(await versionWith("TLSv1.2")).toBe("TLSv1.2");
    expect(await versionWith("TLSv1.1")).toBe("ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION");
  });

  test("DevBoard's own client refuses a wrong name and a foreign authority", async () => {
    const migrateWith = (host: string, authority: string) => {
      const query = `sslmode=verify-full&sslrootcert=${authority}`;
      const url = `postgres://devboard_owner:${stack.ownerPassword}@${host}:5432/devboard?${query}`;
      const start = 'printf %s "$FOREIGN" > /tmp/foreign.crt && exec node "$@"';
      const command = ["--conditions=react-server", "dist/db/migrate.js", "up"];
      return stack.compose(
        ["run", "--rm", "--no-deps", "--env", "FOREIGN", "migrate", "sh", "-c", start, "sh"].concat(
          command,
        ),
        { env: { DATABASE_MIGRATION_URL: url, FOREIGN: foreign } },
      );
    };
    // The same script makes it, so only the key differs.
    const foreign = await inFolder("foreign", `${CERTIFICATES}; cat public/ca.crt`);

    expect(await migrateWith("db", AUTHORITY)).toContain("Nothing to apply");
    // A second name of the same container in the same network.
    await expect(migrateWith(`${stack.project}-db-1`, AUTHORITY)).rejects.toThrow(
      "ERR_TLS_CERT_ALTNAME_INVALID",
    );
    await expect(migrateWith("db", "/tmp/foreign.crt")).rejects.toThrow(
      /CERT_SIGNATURE_FAILURE|UNABLE_TO_VERIFY_LEAF_SIGNATURE/,
    );
  });
});

/** Runs a script in a new folder of `db`, with the tools and the user of the real start. */
const inFolder = (name: string, script: string, env: Record<string, string> = {}) =>
  stack.exec("db", ["bash", "-euc", `mkdir -p /tmp/${name}/public; cd /tmp/${name}; ${script}`], {
    env,
  });
const CERTIFICATES = "/etc/devboard/certificates.sh start keys public";
/** Lines that differ if a certificate differs. */
const FINGERPRINTS =
  "for file in keys/authority.pem keys/server.pem; do openssl x509 -in $file -noout -fingerprint; done";
/** A certificate of the authority in `keys`, which ends soon. */
const endingServer = (keys: string) =>
  `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 20 -subj /CN=db \
     -addext subjectAltName=DNS:db -CA ${keys}/authority.pem -CAkey ${keys}/authority.pem \
     -keyout /tmp/ending.key -out /tmp/ending.crt 2>/dev/null
   cat /tmp/ending.crt /tmp/ending.key > ${keys}/server.pem`;

describe("the certificates of db", () => {
  test("clients get only the public part of the authority", async () => {
    for (const service of ["web", "migrate"] as const) {
      const { Mounts } = await stack.inspect(service);
      const mounts = Mounts.filter(({ Destination }) => /authority|tls|postgres/.test(Destination));
      expect(mounts, service).toMatchObject([{ Destination: "/run/db-authority", RW: false }]);
    }
    const seen = await stack.exec("web", ["sh", "-c", "cd /run/db-authority; ls -A; cat *"]);
    expect(seen).toMatch(
      /^ca\.crt\n-----BEGIN CERTIFICATE-----\n[\w+/=\n]+-----END CERTIFICATE-----\n$/,
    );
    await expect(stack.exec("web", ["touch", AUTHORITY])).rejects.toThrow("Read-only");
  });

  test("only the user of db can read the private keys, and no log holds one", async () => {
    const modes = await stack.exec("db", ["sh", "-c", `stat -c '%a %U %n' ${KEYS} ${KEYS}/*.pem`]);
    expect(modes.trim().split("\n")).toEqual([
      `700 postgres ${KEYS}`,
      `600 postgres ${KEYS}/authority.pem`,
      `600 postgres ${KEYS}/server.pem`,
    ]);
    for (const service of SERVICES) {
      expect(await stack.logs(service), service).not.toMatch(/PRIVATE KEY|BEGIN CERT/);
    }
  });

  test("starts at the same time make one authority", async () => {
    // With two of them a missing lock would show in few runs only.
    const both = `(for i in {1..8}; do ${CERTIFICATES} & done; wait)`;
    const output = await inFolder("both", `${both}; ls keys public; ${VERIFY}`);
    expect(output.match(/new authority/g)).toHaveLength(1);
    expect(output).toContain("server.pem: OK");
    expect(output).not.toContain(".new");
  });
  const VERIFY = "openssl verify -CAfile public/ca.crt -verify_hostname db keys/server.pem";

  test("an interrupted first start is repaired by the next one", async () => {
    const stops = {
      "half an authority": "mkdir keys; echo half > keys/authority.pem.new",
      "no certificate yet": `${CERTIFICATES}; rm keys/server.pem public/ca.crt`,
      "half a certificate": `${CERTIFICATES}; mv keys/server.pem keys/x; head -c 99 keys/x > keys/server.pem.new; rm keys/x`,
    };
    for (const [index, [name, stop]] of Object.entries(stops).entries()) {
      const output = await inFolder(
        `stop-${index}`,
        `${stop}; ${CERTIFICATES}; ls keys; ${VERIFY}`,
      );
      expect(output, name).toContain("server.pem: OK");
      expect(output, name).not.toContain(".new");
    }
  });

  test("a start changes nothing while the certificates are good", async () => {
    const output = await inFolder(
      "again",
      `${CERTIFICATES} >/dev/null; ${FINGERPRINTS}; ${CERTIFICATES}; ${FINGERPRINTS}`,
    );
    const lines = output.trim().split("\n");
    expect(lines).toHaveLength(4);
    expect(lines.slice(2)).toEqual(lines.slice(0, 2));
  });

  test("a changed host name gives a new certificate of the same authority", async () => {
    const address = (host: string) => `postgres://devboard_owner:x@${host}:5432/devboard`;
    const verify = "openssl verify -CAfile public/ca.crt -verify_hostname database keys/server.pem";
    const output = await inFolder(
      "renamed",
      `${CERTIFICATES}; ${FINGERPRINTS}
       DATABASE_MIGRATION_URL=${address("database")} ${CERTIFICATES}; ${FINGERPRINTS}; ${verify}`,
      { DATABASE_MIGRATION_URL: address("db") },
    );
    const prints = output.match(/Fingerprint=.+/gi) ?? [];
    expect(prints).toHaveLength(4);
    expect(prints[2]).toBe(prints[0]);
    expect(prints[3]).not.toBe(prints[1]);
    expect(output).toContain("server.pem: OK");
  });

  test("a start replaces an authority in its last year, and a running db does not", async () => {
    const ending = `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 300 \
      -subj /CN=old -keyout old.key -out old.crt 2>/dev/null; cat old.crt old.key > keys/authority.pem`;
    const running = CERTIFICATES.replace(" start ", " running ");
    const subject = "openssl x509 -in keys/authority.pem -noout -subject";
    const output = await inFolder(
      "last-year",
      `${CERTIFICATES} >/dev/null; ${ending}; ${running}; ${subject}; ${CERTIFICATES}; ${subject}; ${VERIFY}`,
    );
    expect(output).toMatch(/^subject=CN ?= ?old\n.*new authority.*\nsubject=CN ?= ?DevBoard/);
    expect(output).toContain("server.pem: OK");
  });

  // Left behind by a clock that ran ahead and was put right, or seen by a clock that is behind.
  const validIn = (minutes: number) =>
    `-not_before "$(date -u -d "+${minutes} minutes" +%Y%m%d%H%M%SZ)" -not_after "$(date -u -d "+4000 days" +%Y%m%d%H%M%SZ)"`;
  const PAIR = "openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc";
  const RUNNING = CERTIFICATES.replace(" start ", " running ");
  // For the authority certificates.sh tolerates 120 minutes. The 10 minutes on both sides are for a busy
  // machine.
  const INSIDE = 110;
  const BEYOND = [130, 20 * 24 * 60];
  const futureAuthority = (minutes: number) =>
    `${PAIR} ${validIn(minutes)} -subj /CN=future -keyout a.key -out a.crt 2>/dev/null
     cat a.crt a.key > keys/authority.pem`;
  const futureServer = (minutes: number) =>
    `${PAIR} ${validIn(minutes)} -subj /CN=db -addext subjectAltName=DNS:db \
       -CA keys/authority.pem -CAkey keys/authority.pem -keyout s.key -out s.crt 2>/dev/null
     cat s.crt s.key > keys/server.pem`;

  test.each([5, INSIDE, ...BEYOND])(
    "a certificate that becomes valid in %i minutes is made again, also while db runs",
    async (minutes) => {
      for (const [name, command] of Object.entries({ start: CERTIFICATES, running: RUNNING })) {
        const output = await inFolder(
          `future-server-${minutes}-${name}`,
          `${CERTIFICATES} >/dev/null; ${FINGERPRINTS}; ${futureServer(minutes)}; ${VERIFY} 2>&1 || true
           ${command}; ${FINGERPRINTS}; ${VERIFY}`,
        );
        expect(output, name).toContain("certificate is not yet valid");
        expect(output, name).toContain("server.pem: OK");
        const prints = output.match(/Fingerprint=.+/gi) ?? [];
        expect(prints[2], name).toBe(prints[0]);
      }
    },
  );

  test.each(BEYOND)(
    "an authority that becomes valid in %i minutes is made again at a start, and not while db runs",
    async (minutes) => {
      const subject = "openssl x509 -in keys/authority.pem -noout -subject";
      const output = await inFolder(
        `future-authority-${minutes}`,
        `${CERTIFICATES} >/dev/null; ${futureAuthority(minutes)}; ${RUNNING}; ${subject}; ${CERTIFICATES}; ${subject}; ${VERIFY}`,
      );
      expect(output).toMatch(/^subject=CN ?= ?future\n.*new authority.*\nsubject=CN ?= ?DevBoard/);
      expect(output).toContain("server.pem: OK");
    },
  );

  test.each([5, INSIDE])(
    "an authority that becomes valid in %i minutes stays, and the certificate is made again only once",
    async (minutes) => {
      const later = VERIFY.replace("verify", 'verify -attime "$(($(date +%s) + 7200))"');
      const output = await inFolder(
        `slow-clock-${minutes}`,
        `${CERTIFICATES} >/dev/null; ${futureAuthority(minutes)}; ${futureServer(minutes)}; ${FINGERPRINTS}
         ${RUNNING}; ${FINGERPRINTS}; ${RUNNING}; ${FINGERPRINTS}; ${CERTIFICATES}; ${FINGERPRINTS}
         openssl verify -partial_chain -trusted keys/server.pem -verify_hostname db keys/server.pem
         ${VERIFY} 2>&1 || true; echo "2 hours later:"; ${later}`,
      );
      expect(output).not.toContain("new authority");
      const prints = output.match(/Fingerprint=.+/gi) ?? [];
      expect(prints).toHaveLength(8);
      const [authority, server, ...rest] = prints;
      const renewed = rest[1];
      expect(renewed).not.toBe(server);
      expect(rest).toEqual([authority, renewed, authority, renewed, authority, renewed]);
      // The certificate itself is valid now. Clients wait only for the authority.
      expect(output).toMatch(
        /server\.pem: OK\n[^]*CN ?= ?future\n[^]*not yet valid[^]*2 hours later:\nkeys\/server\.pem: OK/,
      );
    },
  );

  /** The certificate that a new connection gets. */
  const served = async () => {
    const script = `
      const options = { host: "db", port: 5432, servername: "db", ALPNProtocols: ["postgresql"],
        ca: require("node:fs").readFileSync("${AUTHORITY}") };
      const socket = require("node:tls").connect(options, () => {
        console.log(socket.getPeerX509Certificate().toString());
        socket.destroy();
      });`;
    return new X509Certificate(await stack.exec("web", ["node", "-e", script]));
  };
  const daysLeft = (certificate: X509Certificate) =>
    (Date.parse(certificate.validTo) - Date.now()) / DAY_MS;

  test("a running db renews its certificate before the end, without a restart", async () => {
    const before = await served();
    expect(daysLeft(before)).toBeGreaterThan(364);
    const started = await asSuperuser("SELECT pg_postmaster_start_time()");
    const authority = await stack.exec("db", ["cat", AUTHORITY]);

    await stack.exec("db", ["bash", "-euc", endingServer(KEYS)]);
    await vi.waitFor(async () => {
      expect((await served()).fingerprint256).not.toBe(before.fingerprint256);
    }, WAIT);

    expect(daysLeft(await served())).toBeGreaterThan(364);
    expect(await asSuperuser("SELECT pg_postmaster_start_time()")).toBe(started);
    expect(await stack.exec("db", ["cat", AUTHORITY])).toBe(authority);
    expect(await readyz()).toBe(200);
  });
});

describe("the proxy", () => {
  const proxy = async (servername = "localhost"): Promise<ConnectionOptions> => ({
    port: Number(new URL(stack.appUrl).port),
    servername,
    ca: await stack.proxyAuthority(),
    ciphers: OLD_CIPHERS,
  });

  test("control: the test client, set to DEFAULT@SECLEVEL=0, connects with TLS 1.1 to a server that allows it", async () => {
    const pem = await inFolder(
      "control",
      `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 2 -subj /CN=localhost \
         -addext subjectAltName=DNS:localhost -keyout key -out crt 2>/dev/null; cat key crt`,
    );
    const server = createServer({
      key: pem,
      cert: pem,
      ciphers: OLD_CIPHERS,
      minVersion: "TLSv1.1",
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const { port } = server.address() as AddressInfo;
      const options = { ...(await proxy()), port, ca: pem };
      expect(await handshake(options, "TLSv1", "TLSv1.1")).toBe("TLSv1.1");
    } finally {
      server.close();
    }
  });

  test("the same client with TLS 1.1 is refused by the proxy", async () => {
    // The alert comes from the proxy. An error of the client itself would have another code.
    const refusal = "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION";
    expect(await handshake(await proxy(), "TLSv1", "TLSv1.1")).toBe(refusal);
    // A name that no site has gets other settings in Caddy.
    expect(await handshake(await proxy("other.test"), "TLSv1", "TLSv1.1")).toBe(refusal);
  });

  test("the proxy accepts 1.2 and 1.3", async () => {
    expect(await handshake(await proxy(), "TLSv1.2", "TLSv1.2")).toBe("TLSv1.2");
    expect(await handshake(await proxy(), "TLSv1.3", "TLSv1.3")).toBe("TLSv1.3");
  });

  test("the Caddyfile names the versions and does not rely on the default", async () => {
    const adapted = await stack.exec("proxy", [
      "sh",
      "-c",
      "caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile 2>/dev/null",
    ]);
    expect(adapted).toContain('"protocol_min":"tls1.2","protocol_max":"tls1.3"');
  });

  test("the right host still reaches web", async () => {
    const ca = await stack.proxyAuthority();
    const ask = (path: string) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        const outgoing = get(new URL(path, stack.appUrl), { ca, agent: false }, (answer) => {
          answer.resume();
          resolve(answer);
        });
        outgoing.on("error", reject);
      });

    await vi.waitFor(async () => expect((await ask("/readyz")).statusCode).toBe(200), WAIT);
    // Only `web` makes a nonce, and Caddy adds `Via` to what it passes on.
    const { headers } = await ask("/");
    expect(headers["content-security-policy"]).toContain("nonce-");
    expect(headers.via).toContain("Caddy");
  });
});

interface ProbeRequest {
  /** The first line and `Host`. */
  readonly line: string;
  readonly host?: string;
  /** Further header lines. */
  readonly headers?: readonly string[];
  readonly bytes?: number;
  /** Sends the body as one chunk, without a length in the headers. */
  readonly isChunked?: boolean;
  /** After the bytes that it has, the client goes on with one byte per second. */
  readonly drips?: boolean;
  /** Goes to this port without TLS: 80 of the proxy, or the one of `web`. */
  readonly plainPort?: number;
}

interface ProbeResult {
  readonly status: number;
  readonly head: string;
  /** Until the proxy closed the connection. */
  readonly seconds: number;
  /** What reached the place of `web`, or null. */
  readonly received: { url: string; bytes: number; isComplete: boolean } | null;
}

const PROBE_PORT = 8088;
const UPSTREAM_PORT = 3999;
/** The name that the second Caddy serves. */
const OWN_HOST = `localhost:${PROBE_PORT}`;
const KB = 1_024;
const WEBHOOK_LIMIT = 5 * KB * KB;

/**
 * Sends every request at the same time, each on its own connection, and notes what arrives behind the
 * proxy. Runs in the network of the stack. Waits longer than any limit of the proxy, so that a missing
 * limit fails a test and does not hang it.
 */
const PROBE = `
  import { createServer } from "node:http";
  import { connect as connectPlain } from "node:net";
  import { connect as connectTls } from "node:tls";
  import { once } from "node:events";

  const { requests, port, upstreamPort, ca } = JSON.parse(process.env.PROBE);
  const received = {};
  const upstream = createServer((incoming, response) => {
    const note = { url: incoming.url, bytes: 0, isComplete: false };
    received[incoming.headers["x-probe"]] = note;
    incoming.on("data", (data) => (note.bytes += data.length));
    incoming.on("error", () => {});
    incoming.on("end", () => { note.isComplete = true; response.end("received"); });
  }).listen(upstreamPort, "127.0.0.1");
  await once(upstream, "listening");

  const send = ([name, { line, host, headers = [], bytes = 0, isChunked, drips, plainPort }]) =>
    new Promise((resolve) => {
      const lines = [line + " HTTP/1.1", "Host: " + host, "X-Probe: " + name, "Connection: close", ...headers];
      if (isChunked) lines.push("Transfer-Encoding: chunked");
      const body = Buffer.alloc(bytes, "x");
      const start = () => {
        socket.write(lines.join("\\r\\n") + "\\r\\n\\r\\n");
        socket.write(isChunked ? bytes.toString(16) + "\\r\\n" + body + "\\r\\n0\\r\\n\\r\\n" : body);
      };
      const began = performance.now();
      const socket = plainPort
        ? connectPlain(plainPort, "127.0.0.1", start)
        : connectTls({ host: "127.0.0.1", port, servername: "localhost", ca }, start);
      const drip = drips && setInterval(() => socket.write("x"), 1_000);
      const patience = setTimeout(() => socket.destroy(), 90_000);
      let head = "";
      socket.setEncoding("latin1").on("data", (text) => (head += text));
      socket.on("error", () => {});
      socket.on("close", () => {
        clearInterval(drip);
        clearTimeout(patience);
        const status = Number(head.split(" ")[1] ?? 0);
        resolve([name, { status, head, seconds: (performance.now() - began) / 1_000 }]);
      });
    });
  const answers = await Promise.all(Object.entries(requests).map(send));
  upstream.close();
  upstream.closeAllConnections();
  const results = answers.map(([name, answer]) => [name, { ...answer, received: received[name] ?? null }]);
  console.log(JSON.stringify(Object.fromEntries(results)));`;

describe("what the proxy lets through", () => {
  let second: Promise<string>;

  beforeAll(async () => {
    // A second Caddy with the same file. A recorder stands in the place of `web`.
    const caddy = "caddy run --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1";
    second = stack.exec("proxy", ["sh", "-c", `${caddy} & echo $! > /tmp/pid; wait; true`], {
      env: { APP_URL: `https://${OWN_HOST}`, WEB_UPSTREAM: `127.0.0.1:${UPSTREAM_PORT}` },
    });
    second.catch(() => {}); // Awaited at the end.
    const reach = `require("node:net").connect(${PROBE_PORT}, "127.0.0.1").on("connect", () => process.exit(0))`;
    await vi.waitFor(() => stack.exec("web", ["node", "-e", reach]), WAIT);
  });
  afterAll(async () => {
    await stack.exec("proxy", ["sh", "-c", "kill $(cat /tmp/pid)"]);
    await second;
  });

  /** Sends to the second Caddy, or with the port of the first one to the real `web`. */
  async function probe<Name extends string>(
    requests: Record<Name, ProbeRequest>,
    port = PROBE_PORT,
  ): Promise<Record<Name, ProbeResult>> {
    const withHost = Object.fromEntries(
      Object.entries<ProbeRequest>(requests).map(([name, one]) => [
        name,
        { host: `localhost:${port}`, ...one },
      ]),
    );
    const settings = {
      requests: withHost,
      port,
      upstreamPort: UPSTREAM_PORT,
      ca: await stack.proxyAuthority(),
    };
    const output = await stack.exec("fake-github", ["node", "--input-type=module", "-"], {
      input: PROBE,
      env: { PROBE: JSON.stringify(settings) },
    });
    return JSON.parse(output) as Record<Name, ProbeResult>;
  }

  test("the proxy answers 421 to a foreign host, also for //x, a full URL, TRACE and /_next/data/<build id>/…", async () => {
    const buildId = (await stack.exec("web", ["cat", ".next/BUILD_ID"])).trim();
    const host = "other.test";
    const results = await probe({
      path: { line: "GET /x", host },
      doubleSlash: { line: "GET //x", host },
      fullUrl: { line: `GET https://${host}/x`, host },
      fullUrlWithOwnHost: { line: `GET https://${host}/x` },
      trace: { line: "TRACE /x", host },
      data: { line: `GET /_next/data/${buildId}/x`, host },
      health: { line: "GET /healthz", host },
      webhook: {
        line: "POST /api/webhooks/github",
        host,
        headers: ["Content-Length: 1"],
        bytes: 1,
      },
      port80: { line: "GET /x", host, plainPort: 80 },
    });

    for (const [name, { status, received }] of Object.entries(results)) {
      expect({ status, received }, name).toEqual({ status: 421, received: null });
    }
  });

  test("the rule for foreign hosts leaves port 80 of the own host its redirect", async () => {
    const { own } = await probe({ own: { line: "GET /x", host: "localhost", plainPort: 80 } });

    expect(own.status).toBe(308);
    expect(own.head).toMatch(/^Location: https:\/\/localhost\b/im);
  });

  test("TRACE to the own host gives 405", async () => {
    const { trace, get: control } = await probe({
      trace: { line: "TRACE /x", headers: ["X-Secret: marker"] },
      get: { line: "GET /x" },
    });

    expect(trace).toMatchObject({ status: 405, received: null });
    expect(trace.head).not.toContain("marker");
    expect(control).toMatchObject({ status: 200, received: { url: "/x", isComplete: true } });
  });

  test("CONNECT to the own host gives 405, also over HTTP/2", async () => {
    const { host, path } = await probe({
      host: { line: `CONNECT ${OWN_HOST}` },
      path: { line: "CONNECT /x" },
    });
    expect(host).toMatchObject({ status: 405, received: null });
    expect(path).toMatchObject({ status: 405, received: null });

    const session = connectHttp2(stack.appUrl, { ca: await stack.proxyAuthority() });
    try {
      await once(session, "remoteSettings");
      // So no client may ask for a WebSocket over HTTP/2.
      expect(session.remoteSettings.enableConnectProtocol ?? false).toBe(false);
      const { host: authority } = new URL(stack.appUrl);
      const stream = session.request({ ":method": "CONNECT", ":authority": authority });
      const [headers] = (await once(stream, "response")) as [Record<string, unknown>];
      expect(headers[":status"]).toBe(405);
    } finally {
      session.destroy();
    }
  });

  /** The sockets of `web` that are open, or closed only by the other side. Port 3000 is 0BB8. */
  const heldByWeb = async () => {
    const sockets = await stack.exec("web", ["sh", "-c", "cat /proc/net/tcp /proc/net/tcp6"]);
    return sockets.split("\n").filter((line) => /^ *\d+: \S+:0BB8 \S+ 0[18] /.test(line)).length;
  };

  test.each([
    ["through the proxy", undefined],
    ["without the proxy", 3_000],
  ])(
    "web answers a request for an upgrade like any other, and keeps no connection, %s",
    async (_, plainPort) => {
      const targets = {
        unknown: "GET /nowhere",
        health: "GET /healthz",
        page: "GET /",
        api: "GET /api/v1/session",
        unknownPost: "POST /nowhere",
        webhook: "POST /api/webhooks/github",
      };
      const port = Number(new URL(stack.appUrl).port);
      const ask = (upgrade: string[]) => {
        // Only a delivery needs the signature. It does not change the other answers.
        const headers = [...upgrade, "X-Hub-Signature-256: sha256=0", "Content-Length: 0"];
        const request = (line: string) => ({ line, headers, ...(plainPort && { plainPort }) });
        const requests = Object.entries(targets).map(([name, line]) => [name, request(line)]);
        return probe(Object.fromEntries(requests) as Record<string, ProbeRequest>, port);
      };
      const ordinary = await ask([]);
      expect(ordinary).toMatchObject({ unknown: { status: 404 }, health: { status: 200 } });
      for (const protocol of ["websocket", "h2c"]) {
        const results = await ask(["Connection: Upgrade", `Upgrade: ${protocol}`]);
        for (const [name, { status, head, seconds }] of Object.entries(results)) {
          expect(status, `${protocol} ${name}`).toBe(ordinary[name]?.status);
          expect(/^Via: .*Caddy/im.test(head), `${protocol} ${name}`).toBe(!plainPort);
          expect(seconds, `${protocol} ${name}`).toBeLessThan(9);
        }
      }
      await vi.waitFor(async () => expect(await heldByWeb()).toBe(0), WAIT);
    },
  );

  test("web itself holds no CONNECT", async () => {
    const results = await probe({
      host: { line: `CONNECT ${OWN_HOST}`, plainPort: 3_000 },
      path: { line: "CONNECT /x", plainPort: 3_000 },
    });
    expect(Math.max(results.host.seconds, results.path.seconds)).toBeLessThan(9);
    await vi.waitFor(async () => expect(await heldByWeb()).toBe(0), WAIT);
  });

  test("the proxy ends a body that stops", async () => {
    const unfinished = (path: string, length: number) => ({
      line: `POST ${path}`,
      headers: [`Content-Length: ${length}`],
      bytes: 100,
    });
    const results = await probe({
      stops: unfinished("/x", 50_000),
      drips: { ...unfinished("/x", 50_000), drips: true },
      webhook: unfinished("/api/webhooks/github", WEBHOOK_LIMIT),
    });

    for (const [name, { seconds, received }] of Object.entries(results)) {
      expect(seconds, name).toBeGreaterThan(9);
      // The limit is 10 seconds. The rest is for a busy machine.
      expect(seconds, name).toBeLessThan(25);
      expect(received, name).toMatchObject({ isComplete: false });
    }
  });

  test("a body above the limit of its path is refused, and a webhook of 5 MB passes", async () => {
    const sized = (path: string, bytes: number, sent = bytes) => ({
      line: `POST ${path}`,
      headers: [`Content-Length: ${bytes}`],
      bytes: sent,
    });
    const aboveLimit = 100_000;
    const results = await probe({
      // One byte more than the limit of `web`, which has to refuse it itself.
      small: sized("/x", 64 * KB + 1),
      webhook: sized("/api/webhooks/github", WEBHOOK_LIMIT),
      webhookAboveWeb: sized("/api/webhooks/github", WEBHOOK_LIMIT + 1),
      large: sized("/x", aboveLimit),
      largeBesideWebhook: sized("/api/webhooks/github/x", aboveLimit),
      // Refused by its length alone, so the body is not sent.
      largeWebhook: sized("/api/webhooks/github", 5.5 * KB * KB, 0),
      largeWithoutLength: { line: "POST /x", bytes: aboveLimit, isChunked: true },
    });

    const passed = (bytes: number) => ({ status: 200, received: { bytes, isComplete: true } });
    expect(results.small).toMatchObject(passed(64 * KB + 1));
    expect(results.webhook).toMatchObject(passed(WEBHOOK_LIMIT));
    expect(results.webhookAboveWeb).toMatchObject(passed(WEBHOOK_LIMIT + 1));
    for (const name of ["large", "largeBesideWebhook", "largeWebhook"] as const) {
      expect(results[name], name).toMatchObject({ status: 413, received: null });
    }
    // Only the count can show that this one is too large.
    expect(results.largeWithoutLength.status).toBe(413);
    expect(results.largeWithoutLength.received).toMatchObject({ isComplete: false });
    expect(results.largeWithoutLength.received?.bytes).toBeLessThan(aboveLimit);
  });

  test("only the exact path of the webhook has its limit, with or without a query", async () => {
    const post = (path: string) => ({
      line: `POST ${path}`,
      headers: ["Content-Length: 100000"],
      bytes: 100_000,
    });
    const refused = await probe({
      upperCase: post("/API/Webhooks/GitHub"),
      doubleSlash: post("//api/webhooks/github"),
      innerDoubleSlash: post("/api//webhooks/github"),
      encodedLetter: post("/api/webhooks/%67ithub"),
      encodedSlash: post("/api/webhooks%2Fgithub"),
      dot: post("/./api/webhooks/github"),
      twoDots: post("/x/../api/webhooks/github"),
      trailingSlash: post("/api/webhooks/github/"),
      inQuery: post("/x?/api/webhooks/github"),
    });
    for (const [name, { status, received }] of Object.entries(refused)) {
      expect({ status, received }, name).toEqual({ status: 413, received: null });
    }

    const { exact, query } = await probe({
      exact: post("/api/webhooks/github"),
      query: post("/api/webhooks/github?x=1"),
    });
    expect(exact).toMatchObject({ status: 200, received: { bytes: 100_000, isComplete: true } });
    expect(query).toMatchObject({ status: 200, received: { bytes: 100_000, isComplete: true } });
  });
});

/** Last, because it leaves `db` with other certificates. */
describe("a restart of db", () => {
  const restart = async (service: Service) => {
    await stack.compose(["restart", service]);
    await vi.waitFor(async () => {
      const id = (await stack.compose(["ps", "--quiet", "db"])).trim();
      expect(await docker("inspect", "--format", "{{.State.Health.Status}}", id)).toBe("healthy\n");
    }, WAIT);
  };

  test("keeps the authority, and a new one is accepted only after web has restarted", async () => {
    const authority = await stack.exec("db", ["cat", AUTHORITY]);
    await restart("db");
    expect(await stack.exec("db", ["cat", AUTHORITY])).toBe(authority);
    await vi.waitFor(async () => expect(await readyz()).toBe(200), WAIT);

    await stack.exec("db", ["rm", "-r", KEYS]);
    await restart("db");
    expect(await stack.exec("db", ["cat", AUTHORITY])).not.toBe(authority);
    expect(await readyz()).toBe(503);
    await restart("web");
    await vi.waitFor(async () => expect(await readyz()).toBe(200), WAIT);
  });
});

/** Very last, because the proxy shares the network of `web`. */
test("web stops by itself on SIGTERM", async () => {
  await stack.compose(["stop", "--timeout", "60", "web"]);
  // Next.js gives 143 at the end of its own stop. 137 would mean that Docker had to kill it.
  expect((await stack.inspect("web")).State).toMatchObject({ Status: "exited", ExitCode: 143 });
});
