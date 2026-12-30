import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { ConfigError, getConfig, type Environment } from "@/platform/config";
import { checkDatabaseAddress, connectionOptions } from "./address";

vi.mock("@/platform/config", async (original) => ({
  ...(await original<object>()),
  getConfig: vi.fn(),
}));

const MARKER = "marker-value";
const ADDRESS = `postgres://user:${MARKER}@${MARKER}.test:5433/devboard`;
const VERIFIED = `${ADDRESS}?sslmode=verify-full`;

let folder: string;
let authority: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-db-"));
  authority = join(folder, `${MARKER}-ca.pem`);
  // prettier-ignore
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
    "-subj", "/CN=test", "-keyout", join(folder, "key.pem"), "-out", authority], { stdio: "ignore" });
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** The TLS settings that the installed `pg` really uses. */
const resolved = (options: object) =>
  (new Client(options) as unknown as { connectionParameters: { ssl: unknown } })
    .connectionParameters.ssl;

function refusal(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    expect(inspect(error)).not.toContain(MARKER);
    return error as ConfigError;
  }
  throw new Error("The address was accepted.");
}

describe("production", () => {
  test.each([
    ["no sslmode", ADDRESS],
    ["an empty sslmode", `${ADDRESS}?sslmode=`],
    ...["disable", "allow", "prefer", "require", "verify-ca", "no-verify", MARKER].map((mode) => [
      mode,
      `${ADDRESS}?sslmode=${mode}`,
    ]),
    ["two values", `${VERIFIED}&sslmode=disable`],
  ])("refuses an address with %s", (_name, address) => {
    const error = refusal(() => connectionOptions("web", "production", address));
    expect(error.problems).toEqual([
      {
        variable: "DATABASE_URL",
        reason:
          "must use sslmode=verify-full when DEVBOARD_ENV is production, which is also the default",
      },
    ]);
  });

  test("names the variable of migrate", () => {
    const error = refusal(() => connectionOptions("migrate", "production", ADDRESS));
    expect(error.message).toContain("DATABASE_MIGRATION_URL");
  });

  test("checks the certificate, with TLS 1.2 or higher", () => {
    const options = connectionOptions("web", "production", VERIFIED);
    expect(resolved(options)).toEqual({ rejectUnauthorized: true, minVersion: "TLSv1.2" });
  });

  test("ignores the TLS setting of the environment", () => {
    vi.stubEnv("PGSSLMODE", "no-verify");
    const options = connectionOptions("web", "production", VERIFIED);
    expect(resolved(options)).toMatchObject({ rejectUnauthorized: true });
  });
});

describe("test and development", () => {
  test.each(["", "?sslmode=disable"])("accept an address with '%s'", (query) => {
    vi.stubEnv("PGSSLMODE", "require");
    expect(resolved(connectionOptions("web", "development", ADDRESS + query))).toBe(false);
  });

  test("refuse a mode whose meaning depends on the version of pg", () => {
    const error = refusal(() => connectionOptions("web", "test", `${ADDRESS}?sslmode=require`));
    expect(error.message).toContain("DATABASE_URL must use sslmode=verify-full or sslmode=disable");
  });
});

describe("every address", () => {
  test("gives its parts to pg, decoded", () => {
    const address = "postgres://a%40b:p%2Fw%3A@[::1]:5433/my%20db";
    expect(connectionOptions("web", "test", address)).toEqual({
      host: "::1",
      port: 5433,
      user: "a@b",
      password: "p/w:",
      database: "my db",
      ssl: false,
    });
  });

  test("leaves out parts that are missing", () => {
    expect(connectionOptions("web", "test", "postgres://db.test")).toEqual({
      host: "db.test",
      ssl: false,
    });
  });

  // pg lets such a parameter replace the host or the TLS settings.
  test.each(["host=other", "ssl=0", "ssl=no-verify", "uselibpqcompat=true", `x=${MARKER}`])(
    "refuses the parameter %s",
    (parameter) => {
      const error = refusal(() =>
        connectionOptions("web", "production", `${VERIFIED}&${parameter}`),
      );
      expect(error.problems[0]?.reason).toBe(
        "may have only the parameters sslmode and sslrootcert",
      );
    },
  );

  test("refuses a wrong percent code", () => {
    const error = refusal(() =>
      connectionOptions("web", "test", `postgres://user:${MARKER}%zz@db.test/x`),
    );
    expect(error.problems[0]?.reason).toBe("holds a wrong percent code");
  });
});

describe("sslrootcert", () => {
  const withAuthority = (path: string) => `${VERIFIED}&sslrootcert=${encodeURIComponent(path)}`;

  test("trusts only the authority in the file", () => {
    const options = connectionOptions("web", "production", withAuthority(authority));
    expect(resolved(options)).toEqual({
      ca: readFileSync(authority, "utf8"),
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
    });
  });

  test("refuses a file that is missing", () => {
    const missing = join(folder, `${MARKER}-missing`);
    const error = refusal(() => connectionOptions("web", "production", withAuthority(missing)));
    expect(error.problems[0]?.reason).toContain("(ENOENT)");
  });

  // Node would trust every public authority if the text were empty.
  test.each(["", "no certificate"])("refuses a file with '%s'", (content) => {
    const file = join(folder, `${MARKER}-wrong`);
    writeFileSync(file, content);
    const error = refusal(() => connectionOptions("web", "production", withAuthority(file)));
    expect(error.problems[0]?.reason).toBe("names an sslrootcert file without a certificate");
  });
});

describe("checkDatabaseAddress", () => {
  const check = (environment: Environment, databaseUrl: string) => () => {
    vi.mocked(getConfig).mockReturnValueOnce({ environment, databaseUrl });
    checkDatabaseAddress("web");
  };

  test("refuses the configured address in production without checked TLS", () => {
    expect(check("production", ADDRESS)).toThrow("DATABASE_URL must use sslmode=verify-full");
  });

  test("accepts it with checked TLS, and in other environments without", () => {
    expect(check("production", VERIFIED)).not.toThrow();
    expect(check("test", ADDRESS)).not.toThrow();
  });
});
