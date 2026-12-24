import { X509Certificate } from "node:crypto";
import { once } from "node:events";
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
