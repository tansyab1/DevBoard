import { PostgreSqlContainer } from "@testcontainers/postgresql";

export const SUPERUSER = "postgres";
const IMAGE = "postgres:18";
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
      .withAutoCleanup(false);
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

/** The path of a certificate inside the container. */
export const certificatePath = (name: "authority" | "other-authority") =>
  `${CERTIFICATES}/${name}.crt`;
