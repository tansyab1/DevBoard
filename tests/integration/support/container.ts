import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { randomUUID } from "node:crypto";
import { getContainerRuntimeClient } from "testcontainers";

export const SUPERUSER = "postgres";
/** The one of compose.yaml. A test compares the two. */
export const IMAGE =
  "postgres:18.7@sha256:5bf055c7e002b432aea71501b03b09c53097f68e4456a87529efb48637fae579";
/** On every container of this file, with a value of its own, so that nothing else is ever removed. */
const LABEL = "devboard.test-container";
/** Docker's answers when a container does not exist, or when its removal has already begun. */
const GONE = [404, 409];
const CERTIFICATES = "/tmp/devboard-tls";

/** Longer than any test file. The container then ends and removes itself, also after a killed run. */
const MAX_LIFETIME_SECONDS = 1_800;
/** Many small pools of parallel tests share one server. */
const MAX_CONNECTIONS = 500;

/** Durability is of no use here, and without it every commit is faster. */
const SETTINGS = {
  fsync: "off",
  synchronous_commit: "off",
  full_page_writes: "off",
  max_connections: MAX_CONNECTIONS,
  ssl: "on",
  ssl_cert_file: `${CERTIFICATES}/server.crt`,
  ssl_key_file: `${CERTIFICATES}/server.key`,
};

/** Far longer than a run waits between creating a container and starting it. */
const FORGOTTEN_MS = 600_000;

const NEW_KEY = "-newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2";

/** Makes the authority of this server, a second one that signed nothing, and a certificate for `localhost`. */
const START = `
set -eu
mkdir ${CERTIFICATES}
cd ${CERTIFICATES}
for name in authority other-authority; do
  openssl req -x509 ${NEW_KEY} -subj "/CN=$name" -keyout $name.key -out $name.crt
done 2>/dev/null
openssl req ${NEW_KEY} -subj /CN=localhost -keyout server.key -out server.csr 2>/dev/null
echo subjectAltName=DNS:localhost > names
openssl x509 -req -in server.csr -CA authority.crt -CAkey authority.key -days 2 -extfile names -out server.crt 2>/dev/null
chown postgres server.key
exec timeout ${MAX_LIFETIME_SECONDS} docker-entrypoint.sh "$@"
`;

/**
 * PostgreSQL 18 in memory, with TLS, on a free port of the loopback address.
 *
 * - The data directory of the image is `/var/lib/postgresql/18/docker` since version 18. The image exits
 *   at once if anything is mounted at the old `/var/lib/postgresql/data`, so the parent is mounted.
 * - The health check of `PostgreSqlContainer` asks over TCP. The temporary server that the image starts
 *   during its set-up listens on a socket only, so the check cannot succeed too early.
 * - Testcontainers' own clean-up container is off: it is one more image and needs the Docker socket.
 */
export class PostgresContainer extends PostgreSqlContainer {
  readonly label = `${LABEL}=${randomUUID()}`;
  /** What Docker is doing during `start()`. */
  step = "creating the container";

  constructor(password: string) {
    super(IMAGE);
    this.withUsername(SUPERUSER)
      .withPassword(password)
      .withDatabase(SUPERUSER)
      .withTmpFs({ "/var/lib/postgresql": "rw" })
      .withEntrypoint(["sh", "-c", START, "start"])
      .withCommand([
        "postgres",
        ...Object.entries(SETTINGS).flatMap(([name, value]) => ["-c", `${name}=${value}`]),
      ])
      .withLabels(Object.fromEntries([this.label.split("=")]) as Record<string, string>)
      .withAutoCleanup(false);
  }

  protected override containerCreated(): Promise<void> {
    this.step = "starting the container";
    return Promise.resolve();
  }

  protected override containerStarting(): Promise<void> {
    this.step = "waiting for PostgreSQL in the container";
    return Promise.resolve();
  }

  /** The IDs of what Docker still has of this container: one or none, in any state. */
  async remains(): Promise<string[]> {
    const { dockerode } = (await getContainerRuntimeClient()).container;
    const found = await dockerode.listContainers({ all: true, filters: { label: [this.label] } });
    return found.map(({ Id }) => Id);
  }

  /** Removes it in any state. Does nothing if Docker has already done so, or is doing it. */
  async remove(): Promise<void> {
    await removeAll(await this.remains());
  }

  protected override beforeContainerCreated(): Promise<void> {
    const ports = Object.keys(this.hostConfig.PortBindings as object);
    this.hostConfig = {
      ...this.hostConfig,
      AutoRemove: true,
      PortBindings: Object.fromEntries(
        ports.map((port) => [port, [{ HostIp: "127.0.0.1", HostPort: "0" }]]),
      ),
    };
    return Promise.resolve();
  }
}

async function removeAll(ids: string[]): Promise<void> {
  const { dockerode } = (await getContainerRuntimeClient()).container;
  for (const id of ids) {
    try {
      await dockerode.getContainer(id).remove({ force: true, v: true });
    } catch (error) {
      if (!GONE.includes((error as { statusCode?: number }).statusCode ?? 0)) throw error;
    }
  }
}

/**
 * Removes what an earlier run could not wait for: containers of this file that were created long ago and
 * never started. Docker may finish a request after the process that made it has ended.
 */
export async function removeForgotten(minimumAgeMs = FORGOTTEN_MS, label = LABEL): Promise<void> {
  const { dockerode } = (await getContainerRuntimeClient()).container;
  const filters = { label: [label], status: ["created"] };
  const found = await dockerode.listContainers({ all: true, filters });
  const latest = Date.now() - minimumAgeMs;
  await removeAll(found.filter(({ Created }) => Created * 1_000 <= latest).map(({ Id }) => Id));
}

/** The path of a certificate inside the container. */
export const certificatePath = (name: "authority" | "other-authority") =>
  `${CERTIFICATES}/${name}.crt`;
