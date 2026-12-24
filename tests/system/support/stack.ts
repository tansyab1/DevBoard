import { execFile, spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PROJECT_LABEL = "com.docker.compose.project";
const LARGEST_OUTPUT = 64 * 1024 * 1024;

/** Building the image and creating the containers on a busy machine. `docker create` alone took 166 s. */
export const STACK_HOOK_MS = 2_400_000;

export const SERVICES = ["db", "migrate", "web", "worker", "proxy", "fake-github"] as const;
export type Service = (typeof SERVICES)[number];

/** The part of `docker inspect` that the tests read. */
export interface Container {
  readonly Image: string;
  readonly Config: { readonly Env: readonly string[]; readonly User: string };
  readonly HostConfig: {
    readonly ReadonlyRootfs: boolean;
    readonly Privileged: boolean;
    readonly CapAdd: readonly string[] | null;
    readonly CapDrop: readonly string[] | null;
    readonly SecurityOpt: readonly string[] | null;
    readonly PortBindings: Readonly<Record<string, readonly { HostIp: string }[]>> | null;
    readonly Ulimits: readonly { Name: string; Hard: number; Soft: number }[] | null;
  };
  readonly Mounts: readonly { Source: string; Destination: string; RW: boolean }[];
  readonly State: { readonly Status: string; readonly ExitCode: number };
}

/**
 * Removes everything of one project once its standard input closes. That also happens when the test run
 * is killed. A command that builds or creates something may still be working then. It is not ended but awaited:
 * Docker finishes a container that it has begun, and that took more than five minutes on a busy machine.
 * `down` finds volumes only through containers, so the label of the project finds what it leaves.
 */
const CLEAN_UP = `
cat > /dev/null
seconds=1800
while [ "$seconds" -gt 0 ] && pgrep -f -- "--project-name $PROJECT .*(build|up --detach|run --rm)"; do
  seconds=$((seconds - 1))
  sleep 1
done
of_project="label=${PROJECT_LABEL}=$PROJECT"
tries=100
is_clean=
while [ -z "$is_clean" ] && [ "$tries" -gt 0 ]; do
  tries=$((tries - 1))
  docker compose --project-name "$PROJECT" down --volumes --remove-orphans --timeout 5
  containers=$(docker ps -aq --filter "$of_project") &&
    volumes=$(docker volume ls -q --filter "$of_project") &&
    networks=$(docker network ls -q --filter "$of_project") &&
    if [ -z "$containers$volumes$networks" ]; then
      is_clean=yes
    else
      [ -z "$volumes" ] || docker volume rm $volumes
      [ -z "$networks" ] || docker network rm $networks
    fi
  [ -n "$is_clean" ] || sleep 5
done
docker image rm "$PROJECT-app"
rm -r "$FILES"
[ -n "$is_clean" ]
`;

export interface CommandOptions {
  readonly input?: string;
  readonly env?: Readonly<Record<string, string>>;
}

/** One running copy of compose.yaml with compose.test.yaml, under a name of its own. */
export class Stack {
  readonly project = `devboard-test-${randomBytes(4).toString("hex")}`;
  readonly ownerPassword = randomBytes(24).toString("hex");
  readonly runtimePassword = randomBytes(24).toString("hex");
  readonly encryptionKey = randomBytes(32).toString("base64");
  /** Only this user can read it. It goes away with the stack. */
  readonly folder = mkdtempSync(join(tmpdir(), "devboard-system-"));
  readonly #cleaner: ChildProcess;
  #env: NodeJS.ProcessEnv = hostEnvironment();
  appUrl = "";

  /** `overlays` are further Compose files, laid over the two. */
  constructor(private readonly overlays: readonly string[] = []) {
    this.#cleaner = spawn("sh", ["-c", CLEAN_UP], {
      cwd: tmpdir(),
      detached: true,
      stdio: ["pipe", "ignore", "ignore"],
      env: { ...hostEnvironment(), PROJECT: this.project, FILES: this.folder },
    });
    this.#cleaner.unref();
  }

  async start(): Promise<void> {
    const key = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const keyFile = join(this.folder, "app-key.pem");
    writeFileSync(keyFile, key.privateKey);
    const [proxyPort, githubPort] = await freePorts(2);
    const address = (role: string, password: string) =>
      `postgres://${role}:${password}@db:5432/devboard?sslmode=verify-full&sslrootcert=/run/db-authority/ca.crt`;
    this.appUrl = `https://localhost:${proxyPort}`;
    this.#env = {
      ...hostEnvironment(),
      TEST_PROXY_PORT: String(proxyPort),
      TEST_GITHUB_PORT: String(githubPort),
      DATABASE_URL: address("devboard_app", this.runtimePassword),
      DATABASE_MIGRATION_URL: address("devboard_owner", this.ownerPassword),
      APP_ENCRYPTION_KEY: this.encryptionKey,
      GITHUB_APP_KEY_SEALED_FILE: keyFile,
    };
    await this.compose(["build"]);
    await this.compose(["up", "--detach", "--no-build"]);
  }

  /** Runs Compose for this project. A developer's `.env` has no part in it. */
  async compose(command: readonly string[], options: CommandOptions = {}): Promise<string> {
    const files = ["compose.yaml", "compose.test.yaml", ...this.overlays].flatMap((file) => [
      "--file",
      file,
    ]);
    return execute(
      ["compose", "--project-name", this.project, "--env-file", "/dev/null", ...files, ...command],
      { ...this.#env, ...options.env },
      options.input,
    );
  }

  /** Runs a command in a running container and gives its standard output. */
  exec(service: Service, command: readonly string[], options: CommandOptions = {}) {
    const variables = Object.entries(options.env ?? {}).flatMap(([name, value]) => [
      "--env",
      `${name}=${value}`,
    ]);
    return this.compose(["exec", "--no-TTY", ...variables, service, ...command], {
      ...(options.input !== undefined && { input: options.input }),
    });
  }

  async inspect(service: Service): Promise<Container> {
    const id = (await this.compose(["ps", "--all", "--quiet", service])).trim();
    const [container] = JSON.parse(await docker("inspect", id)) as Container[];
    if (!container) throw new Error(`${service} has no container`);
    return container;
  }

  /** The root certificate that Caddy made for `localhost`. */
  proxyAuthority(): Promise<string> {
    return this.exec("proxy", ["cat", "/data/caddy/pki/authorities/local/root.crt"]);
  }

  /** Both output streams of a service. */
  async logs(service: Service): Promise<string> {
    const id = (await this.compose(["ps", "--all", "--quiet", service])).trim();
    const { stdout, stderr } = await run("docker", ["logs", id], {
      env: hostEnvironment(),
      maxBuffer: LARGEST_OUTPUT,
    });
    return stdout + stderr;
  }

  /** Removes the containers, networks, volumes, the image and the files, and waits for the end of it. */
  async remove(): Promise<void> {
    // Without this, a process that waits for nothing else ends here, with 0 and before its own result.
    this.#cleaner.ref();
    const ended = once(this.#cleaner, "exit");
    this.#cleaner.stdin?.end();
    const [code] = (await ended) as [number | null];
    if (code !== 0) {
      throw new Error(
        `Something of the test may be left. Look with "docker ps -a --filter label=${PROJECT_LABEL}=${this.project}".`,
      );
    }
  }
}

export async function docker(...command: string[]): Promise<string> {
  return execute(command, hostEnvironment());
}

/**
 * Runs Docker in a process group of its own, with files for its output. Then neither Ctrl+C nor the end
 * of the test run stops it, and CLEAN_UP can wait for it.
 */
async function execute(command: string[], env: NodeJS.ProcessEnv, input = ""): Promise<string> {
  const [out, err] = [temporaryFile(), temporaryFile()];
  try {
    const child = spawn("docker", command, {
      cwd: ROOT,
      env,
      detached: true,
      stdio: ["pipe", out.write, err.write],
    });
    // The command may end without reading its input.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
    const [code] = (await once(child, "exit")) as [number | null];
    const output = readFileSync(out.read, "utf8");
    if (code === 0) return output;
    const errors = readFileSync(err.read, "utf8");
    throw new Error(`docker ${command.join(" ")} ended with ${code}:\n${output}${errors}`);
  } finally {
    for (const { read, write } of [out, err]) [read, write].forEach((file) => closeSync(file));
  }
}

/** A file that has lost its name, so it goes away with the last process that uses it. */
function temporaryFile(): { read: number; write: number } {
  const folder = mkdtempSync(join(tmpdir(), "devboard-output-"));
  const path = join(folder, "output");
  const file = { write: openSync(path, "w"), read: openSync(path, "r") };
  rmSync(folder, { recursive: true });
  return file;
}

/** What the Docker client needs. Nothing else of the developer's environment reaches Compose. */
function hostEnvironment(): NodeJS.ProcessEnv {
  const names = /^(NODE_ENV|PATH|HOME|XDG_RUNTIME_DIR|DOCKER_.*|BUILDX_.*)$/;
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => names.test(name)),
  ) as NodeJS.ProcessEnv;
}

/** Ports that were free a moment ago. The port is part of `APP_URL`, so Docker cannot choose it. */
async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(
    Array.from({ length: count }, async () => {
      const server = createServer().listen(0, "127.0.0.1");
      await once(server, "listening");
      return server;
    }),
  );
  const ports = servers.map((server) => (server.address() as AddressInfo).port);
  await Promise.all(servers.map((server) => once(server.close(), "close")));
  return ports;
}
