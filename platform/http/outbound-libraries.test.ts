import { createHash } from "node:crypto";
import { Octokit } from "@octokit/core";
import * as oauth from "oauth4webapi";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { createOutboundFetch } from "./outbound";

describe("the libraries, against the fake GitHub", () => {
  let fake: FakeGithub;
  let outbound: ReturnType<typeof createOutboundFetch>;

  beforeEach(async () => {
    fake = await startFakeGithub();
    outbound = createOutboundFetch({
      environment: "test",
      githubApiUrl: fake.urls.api,
      githubWebUrl: fake.urls.web,
      npmRegistryUrl: fake.urls.npm,
      pypiUrl: fake.urls.pypi,
    });
  });
  afterEach(() => fake.close());

  test("oauth4webapi exchanges a code through the wrapper", async () => {
    const callback = "http://localhost:3000/auth/github/callback";
    const verifier = oauth.generateRandomCodeVerifier();
    const authorize = new URL("/login/oauth/authorize", fake.urls.web);
    authorize.search = new URLSearchParams({
      client_id: fake.credentials.clientId,
      redirect_uri: callback,
      state: "a-state",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    // This is the part of the browser, so it does not go through the wrapper.
    const consent = await fetch(authorize, { redirect: "manual" });
    const server: oauth.AuthorizationServer = {
      issuer: fake.urls.web,
      token_endpoint: `${fake.urls.web}/login/oauth/access_token`,
    };
    const client: oauth.Client = { client_id: fake.credentials.clientId };
    const parameters = oauth.validateAuthResponse(
      server,
      client,
      new URL(consent.headers.get("location") ?? "missing:"),
      "a-state",
    );

    const response = await oauth.authorizationCodeGrantRequest(
      server,
      client,
      oauth.ClientSecretPost(fake.credentials.clientSecret),
      parameters,
      callback,
      verifier,
      {
        [oauth.customFetch]: outbound,
        [oauth.allowInsecureRequests]: true,
        headers: { accept: "application/json" },
      },
    );

    const result = await oauth.processAuthorizationCodeResponse(server, client, response);
    expect(result.access_token).toMatch(/^ghu_/);
  });

  test("Octokit reads, follows a renamed repository, and gets the code of an error", async () => {
    const octokit = new Octokit({
      auth: fake.installationToken(),
      baseUrl: fake.urls.api,
      request: { fetch: outbound },
    });
    const { data } = await octokit.request("GET /installation/repositories");
    const { repositories } = data as { repositories: { id: number; full_name: string }[] };
    const [repository] = repositories;
    if (!repository) throw new Error("The fake has no repository");
    fake.control.updateRepository({ id: repository.id, name: "renamed" });

    const renamed = await octokit.request(`GET /repos/${repository.full_name}`);
    expect(renamed.status).toBe(200);
    expect(renamed.data).toMatchObject({ id: repository.id, name: "renamed" });
    expect(renamed.url).toBe(`${fake.urls.api}/repositories/${repository.id}`);

    await fake.close();
    const failure = octokit.request("GET /installation/repositories");
    await expect(failure).rejects.toMatchObject({
      cause: { name: "OutboundError", code: "network" },
    });
  });
});
