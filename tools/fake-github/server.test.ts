import { spawn } from "node:child_process";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { watchOutput } from "../../tests/helpers/child-output";

import { INSTALLATION_ID, OWNER } from "./app";
import { readSettings, startFakeGithub, type FakeGithub } from "./server";

const LIST = "/installation/repositories";

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

const callApi = (path: string, headers: Record<string, string> = {}) =>
  fetch(new URL(path, fake.urls.api), {
    headers: { authorization: `Bearer ${fake.installationToken()}`, ...headers },
  });

const command = (name: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(new URL(`/${name}`, fake.urls.control), {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("addresses", () => {
  test("five loopback ports that are free, also for two at a time", async () => {
    const other = await startFakeGithub();
    const urls = [...Object.values(fake.urls), ...Object.values(other.urls)];
    await other.close();

    expect(new Set(urls).size).toBe(10);
    for (const url of urls) expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  test("a used port stops the start and leaves nothing open", async () => {
    const blocker = createServer().listen(0, "127.0.0.1");
    await once(blocker, "listening");
    const { port } = blocker.address() as { port: number };

    await expect(startFakeGithub({ ports: { web: port } })).rejects.toThrow("EADDRINUSE");
    blocker.close();
  });

  test("bodies name the address that was called, and never the real GitHub", async () => {
    fake.control.load({ repositories: [{ name: "one" }] });
    const named = fake.urls.api.replace("127.0.0.1", "localhost");
    const response = await fetch(`${named}/repos/${OWNER.login}/one`);
    const body = (await response.json()) as { url: string; html_url: string };

    expect(body.url).toBe(`${named}/repos/${OWNER.login}/one`);
    expect(new URL(body.html_url).origin).toBe(fake.urls.web.replace("127.0.0.1", "localhost"));
    expect(JSON.stringify(body)).not.toMatch(/\/\/(api\.)?github\.com/);
  });

  test("the public address of the web pages can be set", async () => {
    const other = await startFakeGithub({ webUrl: "http://github.test:8080" });
    other.control.load({ repositories: [{ name: "one" }] });
    const body: unknown = await (await fetch(`${other.urls.api}/repos/${OWNER.login}/one`)).json();
    await other.close();

    expect(body).toMatchObject({ html_url: `http://github.test:8080/${OWNER.login}/one` });
  });
});

describe("API rules", () => {
  test("every answer has a request ID", async () => {
    const ids = await Promise.all(
      [LIST, "/nothing"].map(async (path) =>
        (await callApi(path)).headers.get("x-github-request-id"),
      ),
    );

    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(null);
  });

  test("unknown paths, wrong methods and a trailing slash answer 404", async () => {
    const token = `Bearer ${fake.installationToken()}`;
    const wrong = await fetch(new URL(LIST, fake.urls.api), {
      method: "POST",
      headers: { authorization: token },
    });

    expect(wrong.status).toBe(404);
    expect((await callApi("/nothing")).status).toBe(404);
    expect((await callApi(`${LIST}/`)).status).toBe(404);
    expect((await callApi("/repos/%E0%A4%A/x")).status).toBe(404);
    expect((await callApi("/repositories/abc")).status).toBe(404);
    expect((await fetch(new URL("/login/oauth/authorize", fake.urls.api))).status).toBe(404);
    expect((await fetch(new URL("/user", fake.urls.web))).status).toBe(404);
  });

  test("an unknown version answers 400", async () => {
    expect((await callApi(LIST, { "x-github-api-version": "2020-01-01" })).status).toBe(400);
    expect((await callApi(LIST, { "x-github-api-version": "2022-11-28" })).status).toBe(200);
  });

  test("a request without a user agent answers 403", async () => {
    const status = await new Promise((resolve, reject) => {
      httpRequest(new URL(LIST, fake.urls.api), (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on("error", reject)
        .end();
    });

    expect(status).toBe(403);
  });

  test("a broken body answers 400, and a very large one 413", async () => {
    const send = async (body: string) =>
      (
        await fetch(new URL(`/app/installations/${INSTALLATION_ID}/access_tokens`, fake.urls.api), {
          method: "POST",
          headers: { authorization: `Bearer ${await fake.appJwt()}` },
          body,
        })
      ).status;

    expect(await send("{")).toBe(400);
    expect(await send("[1]")).toBe(400);
    expect(await send(`"${"x".repeat(1_100_000)}"`)).toBe(413);
  });
});

describe("control", () => {
  test("has a port of its own, so no path of GitHub reaches it", async () => {
    expect((await command("state")).status).toBe(200);
    for (const url of [fake.urls.api, fake.urls.web]) {
      const response = await fetch(new URL("/state", url), { method: "POST" });
      expect(response.status).toBe(404);
    }
  });

  test("does the same over HTTP as in the process", async () => {
    const loaded = await command("load", { repositories: [{ name: "from-http" }] });
    await command("addFault", {
      match: { kind: "repository_list" },
      effect: { type: "answer", status: 502 },
      times: 1,
    });

    expect(await loaded.json()).toMatchObject({ repositories: [{ name: "from-http" }] });
    expect((await callApi(LIST)).status).toBe(502);
    expect(await (await callApi(LIST)).json()).toMatchObject({
      repositories: [{ name: "from-http" }],
    });
  });

  test("explains a wrong command", async () => {
    const wrong = await command("addFault", { effect: { type: "explode" } });

    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({
      error: expect.stringContaining("effect") as string,
    });
    expect((await command("load", { typo: 1 })).status).toBe(400);
    expect((await command("removeInstallation", { id: 1 })).status).toBe(400);
    expect((await command("unknown")).status).toBe(404);
    expect((await command("constructor")).status).toBe(404);
    expect((await fetch(new URL("/state", fake.urls.control))).status).toBe(404);
  });

  test("a web page cannot send commands", async () => {
    const simple = await command("reset", {}, { "content-type": "text/plain" });

    expect(simple.status).toBe(415);
    expect(simple.headers.has("access-control-allow-origin")).toBe(false);
  });

  describe("the Host header", () => {
    const statusFor = (other: FakeGithub, host: string, path = "/state") =>
      new Promise<number | undefined>((resolve, reject) => {
        const headers = { host, "content-type": "application/json" };
        // Without `setHost: false`, Node replaces an empty name with the right one.
        const options = { method: "POST", headers, setHost: false };
        httpRequest(new URL(path, other.urls.control), options, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
          .on("error", reject)
          .end("{}");
      });

    test("a name that is not of this machine is refused, so DNS rebinding reaches nothing", async () => {
      const { port } = new URL(fake.urls.control);
      const wrong = [
        "rebound.example",
        `rebound.example:${port}`,
        "127.0.0.1.rebound.example",
        "localhost.rebound.example",
        "rebound.example@localhost",
        "192.0.2.1",
        "fake-github",
        "",
      ];
      for (const host of wrong) {
        expect({ host, status: await statusFor(fake, host) }).toEqual({ host, status: 403 });
      }
      expect(await statusFor(fake, "rebound.example", "/health")).toBe(403);
    });

    test("loopback names and addresses are accepted, with or without a port", async () => {
      const { port } = new URL(fake.urls.control);
      for (const host of ["localhost", `LOCALHOST:${port}`, "127.0.0.1", `[::1]:${port}`]) {
        expect({ host, status: await statusFor(fake, host) }).toEqual({ host, status: 200 });
      }
    });

    test("a service name is accepted only if it is a setting", async () => {
      const options = readSettings({ FAKE_GITHUB_CONTROL_HOSTS: "fake-github, Other.test" });
      const other = await startFakeGithub({ host: "0.0.0.0", controlHosts: options.controlHosts });
      try {
        expect(await statusFor(other, "fake-github:4012")).toBe(200);
        expect(await statusFor(other, "other.test")).toBe(200);
        expect(await statusFor(other, "0.0.0.0:4012")).toBe(200);
        expect(await statusFor(other, "third.test")).toBe(403);
      } finally {
        await other.close();
      }
    });

    test("the setting takes names and no pattern", () => {
      for (const FAKE_GITHUB_CONTROL_HOSTS of ["*", "*.test", "a.test:80", "http://a.test", ""]) {
        expect(() => readSettings({ FAKE_GITHUB_CONTROL_HOSTS })).toThrow(
          "FAKE_GITHUB_CONTROL_HOSTS",
        );
      }
    });
  });

  test("answers a health check", async () => {
    const response = await fetch(new URL("/health", fake.urls.control));

    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("records requests without a token or an OAuth code", async () => {
    fake.control.load({ repositories: [{ name: "one" }] });
    const token = fake.installationToken();
    const etag =
      (
        await callApi(`/repos/${OWNER.login}/one`, { authorization: `Bearer ${token}` })
      ).headers.get("etag") ?? "";
    await callApi(`/repos/${OWNER.login}/one`, { "if-none-match": etag });
    await callApi(`${LIST}?page=2`);
    await fetch(new URL("/login/oauth/authorize?client_id=x&state=secret-state", fake.urls.web));
    const all = fake.control.requests({});

    expect(all).toMatchObject([
      {
        service: "api",
        method: "GET",
        kind: "repository",
        repository: `${OWNER.login}/one`,
        caller: `installation:${INSTALLATION_ID}`,
        status: 200,
        isConditional: false,
        inFlight: 1,
      },
      { status: 304, isConditional: true },
      { path: LIST, query: { page: "2" }, kind: "repository_list" },
      { service: "web", kind: "authorize", path: "/login/oauth/authorize", query: {}, status: 404 },
    ]);
    expect(fake.control.requests({ kind: "repository" })).toHaveLength(2);
    expect(JSON.stringify(all)).not.toContain("secret-state");
    expect(JSON.stringify(all)).not.toContain(token);
    fake.control.clearRequests();
    expect(fake.control.requests({})).toEqual([]);
  });

  test("a reset brings back the start", async () => {
    const before = fake.control.state();
    fake.control.load({ accounts: [OWNER], repositories: [], installations: [] });
    fake.control.signIn({ decision: "deny" });
    fake.control.updateApp({ setupUrl: null });
    fake.control.addFault({ match: {}, effect: { type: "answer", status: 502 } });
    fake.control.startSecondaryLimit({ seconds: 600 });
    fake.control.setValidators({ dependOnToken: true });
    fake.control.advanceClock({ ms: 1_000_000 });
    fake.control.reset();

    expect(fake.control.state()).toEqual(before);
    const response = await callApi(LIST);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-ratelimit-used")).toBe("1");
    expect(fake.control.requests({})).toHaveLength(1);
  });

  test("shows the state without a secret", () => {
    const text = JSON.stringify(fake.control.state());

    expect(text).not.toContain(fake.credentials.clientSecret);
    expect(text).not.toContain("PRIVATE KEY");
  });
});

describe("start from the command line", () => {
  const RUN = ["--import", "tsx", "tools/fake-github/server.ts"];

  test("reads its settings and has fixed ports", () => {
    expect(readSettings({})).toEqual({
      host: "127.0.0.1",
      ports: { api: 4010, web: 4011, control: 4012, npm: 4013, pypi: 4014 },
    });
    expect(
      readSettings({
        FAKE_GITHUB_HOST: "0.0.0.0",
        FAKE_GITHUB_API_PORT: "1",
        FAKE_GITHUB_WEB_PORT: "2",
        FAKE_GITHUB_CONTROL_PORT: "3",
        FAKE_GITHUB_NPM_PORT: "4",
        FAKE_GITHUB_PYPI_PORT: "5",
        FAKE_GITHUB_CONTROL_HOSTS: "fake-github",
        FAKE_GITHUB_WEB_URL: "http://github.test:2",
        FAKE_GITHUB_APP_URL: "https://localhost",
        FAKE_GITHUB_APP_KEY_FILE: "/keys/app.pem",
      }),
    ).toEqual({
      host: "0.0.0.0",
      ports: { api: 1, web: 2, control: 3, npm: 4, pypi: 5 },
      controlHosts: ["fake-github"],
      webUrl: "http://github.test:2",
      appKeyFile: "/keys/app.pem",
      app: {
        callbackUrls: ["https://localhost/auth/github/callback"],
        setupUrl: "https://localhost/github/setup",
      },
    });
  });

  test("refuses a wrong port and production", () => {
    expect(() => readSettings({ FAKE_GITHUB_API_PORT: "many" })).toThrow("FAKE_GITHUB_API_PORT");
    expect(() => readSettings({ DEVBOARD_ENV: "production" })).toThrow("production");
  });

  test("listens when it is run, and stops on a signal", async () => {
    const child = spawn(process.execPath, RUN, {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        FAKE_GITHUB_API_PORT: "0",
        FAKE_GITHUB_WEB_PORT: "0",
        FAKE_GITHUB_CONTROL_PORT: "0",
        FAKE_GITHUB_NPM_PORT: "0",
        FAKE_GITHUB_PYPI_PORT: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const { until, output } = watchOutput(child);
    const closed = once(child, "exit");
    try {
      const control = await until((text) => /control (http:[^\s,]+)[\s,]/.exec(text)?.[1]);
      const health = await fetch(new URL("/health", control));

      expect(health.status).toBe(200);
      expect(output()).not.toMatch(/secret|PRIVATE/i);
    } finally {
      child.kill("SIGTERM");
    }

    expect(await closed).toEqual([0, null]);
  }, 20_000);
});
