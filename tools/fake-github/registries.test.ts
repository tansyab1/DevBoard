import { afterEach, beforeEach, expect, test } from "vitest";

import { startFakeGithub, type FakeGithub } from "./server";

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
  fake.control.putPackage({ registry: "npm", name: "demo-kit", versions: ["1.0.0", "1.1.0"] });
  fake.control.putPackage({ registry: "npm", name: "@demo-scope/kit", versions: ["3.0.0"] });
  fake.control.putPackage({ registry: "pypi", name: "Demo_Kit", versions: ["0.9", "1.0"] });
});
afterEach(() => fake.close());

const npm = (path: string, headers: Record<string, string> = {}) =>
  fetch(new URL(path, fake.urls.npm), { headers });
const pypi = (path: string) => fetch(new URL(path, fake.urls.pypi));

test("npm gives a package, its latest version and one version", async () => {
  expect(await (await npm("/demo-kit")).json()).toMatchObject({
    _id: "demo-kit",
    name: "demo-kit",
    "dist-tags": { latest: "1.1.0" },
    versions: { "1.0.0": { version: "1.0.0" }, "1.1.0": { _id: "demo-kit@1.1.0" } },
  });
  expect(await (await npm("/demo-kit/latest")).json()).toMatchObject({ version: "1.1.0" });
  expect(await (await npm("/demo-kit/1.0.0")).json()).toMatchObject({ version: "1.0.0" });
  expect((await npm("/demo-kit/9.9.9")).status).toBe(404);
});

test("npm gives the short form when it is asked for", async () => {
  const response = await npm("/demo-kit", { accept: "application/vnd.npm.install-v1+json" });
  const body = (await response.json()) as object;

  expect(response.headers.get("content-type")).toContain("application/vnd.npm.install-v1+json");
  expect(Object.keys(body).toSorted()).toEqual(["dist-tags", "modified", "name", "versions"]);
});

test("npm finds a name with a scope in both forms", async () => {
  for (const path of ["/@demo-scope%2fkit", "/@demo-scope/kit", "/@demo-scope%2fkit/latest"]) {
    expect(await (await npm(path)).json()).toMatchObject({ name: "@demo-scope/kit" });
  }
});

test("PyPI gives a project and a release, and compares names in their normal form", async () => {
  const project = (await (await pypi("/pypi/demo-kit/json")).json()) as object;

  expect(project).toMatchObject({
    info: { name: "Demo_Kit", version: "1.0", yanked: false },
    releases: { "0.9": [], "1.0": [] },
  });
  const release = (await (await pypi("/pypi/demo.kit/0.9/json")).json()) as object;
  expect(release).toMatchObject({ info: { version: "0.9" } });
  expect(release).not.toHaveProperty("releases");
  expect((await pypi("/pypi/demo-kit/7/json")).status).toBe(404);
});

test("a name that was never published answers 404, also after a removal", async () => {
  expect((await npm("/nobody-has-this")).status).toBe(404);
  expect((await pypi("/pypi/nobody-has-this/json")).status).toBe(404);
  fake.control.removePackage({ registry: "npm", name: "demo-kit" });
  expect((await npm("/demo-kit")).status).toBe(404);
  expect((await pypi("/pypi/demo-kit/json")).status).toBe(200);
});

test("a registry can send a false version", async () => {
  const versions = ["9".repeat(5_000)];
  fake.control.putPackage({ registry: "npm", name: "demo-kit", versions });

  expect(await (await npm("/demo-kit/latest")).json()).toMatchObject({ version: versions[0] });
});

test("the log shows requests to a registry, and they cost nothing at GitHub", async () => {
  await npm("/demo-kit");
  await pypi("/pypi/demo-kit/json");
  const response = await fetch(new URL("/rate_limit", fake.urls.api));

  expect(fake.control.requests({})).toMatchObject([
    { service: "npm", kind: "npm_package", path: "/demo-kit", caller: "anonymous" },
    { service: "pypi", kind: "pypi_project", status: 200 },
    { service: "api" },
  ]);
  expect(await response.json()).toMatchObject({ resources: { core: { used: 0 } } });
  expect((await npm("/rate_limit")).status).toBe(404);
});
