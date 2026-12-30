/**
 * Registration of an App from a manifest: the page of GitHub that asks for the name, the way back
 * with a code, and the change of the code into the App with its secrets.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest
 * - https://docs.github.com/en/rest/apps/apps#create-a-github-app-from-a-manifest
 * - https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app (name)
 *
 * Not documented, so T-136 compares it: the address behind the button, that a code works once, its
 * form, the statuses and texts of the refusals, that an unknown field is refused, how a slug is made
 * from a name, that `http` on a loopback address may be the redirect address, that `hook_attributes`
 * may be missing, that the webhook secret then still comes.
 * The fake does not check whether GitHub could reach the webhook address.
 *
 * Simplified: the new App is only handed out. Sign-in and tokens stay with the App of `server.ts`.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";

import type { World } from "./app";
import { appKey, redirect } from "./auth";
import { problem, Refusal, type Answer, type Now } from "./limits";
import type { Origins, Route } from "./server";

const CODE_LIFETIME = 3_600_000;
const FIRST_ID = 3_101;
const LONGEST_NAME = 34;

const manifestSchema = z.strictObject({
  name: z.string().optional(),
  url: z.url(),
  hook_attributes: z.strictObject({ url: z.url(), active: z.boolean().optional() }).optional(),
  // GitHub does not mark it as required, but without it no code can come back.
  redirect_url: z.url(),
  callback_urls: z.array(z.url()).max(10).optional(),
  setup_url: z.url().optional(),
  description: z.string().optional(),
  public: z.boolean().optional(),
  default_events: z.array(z.string()).optional(),
  default_permissions: z.record(z.string(), z.enum(["read", "write", "admin"])).optional(),
  request_oauth_on_install: z.boolean().optional(),
  setup_on_update: z.boolean().optional(),
});
type Manifest = z.infer<typeof manifestSchema>;

interface Registration {
  readonly id: number;
  readonly name: string;
  readonly slug: string;
  readonly ownerId: number;
  readonly manifest: Manifest;
  readonly createdAt: number;
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z\d]+/g, "-")
    .replace(/^-|-$/g, "");

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

const newSecret = () => randomBytes(20).toString("hex");

function readManifest(text: unknown): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(String(text));
  } catch {
    throw new Refusal(problem(422, "The manifest is not valid JSON"));
  }
  const manifest = manifestSchema.safeParse(value);
  if (!manifest.success) throw new Refusal(problem(422, z.prettifyError(manifest.error)));
  return manifest.data;
}

export class Manifests {
  readonly #now: Now;
  readonly #codes = new Map<string, Registration>();
  readonly #slugs = new Set<string>();

  constructor(now: Now) {
    this.#now = now;
  }

  /** The page with the name of the App. Nothing exists before its button is used. */
  page(manifestText: unknown, state: string | undefined): Answer {
    const { name = "" } = readManifest(manifestText);
    const query = state === undefined ? "" : `?${new URLSearchParams({ state }).toString()}`;
    return {
      status: 200,
      body: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Create GitHub App (fake)</title></head>
<body>
<h1>Create GitHub App (fake)</h1>
<form method="post" action="/settings/apps${escapeHtml(query)}">
<input type="hidden" name="manifest" value="${escapeHtml(String(manifestText))}">
<label for="name">GitHub App name</label>
<input id="name" name="name" value="${escapeHtml(name)}">
<button type="submit">Create GitHub App</button>
</form>
</body>
</html>`,
    };
  }

  create(fields: Record<string, unknown>, state: string | undefined, ownerId: number | null) {
    if (ownerId === null) return problem(403, "The account did not agree");
    const manifest = readManifest(fields.manifest);
    const name = String(fields.name);
    const slug = slugOf(name);
    if (slug === "" || name.length > LONGEST_NAME || this.#slugs.has(slug)) {
      return problem(422, "The name is missing, too long or already taken");
    }
    this.#slugs.add(slug);
    const code = newSecret();
    const id = FIRST_ID + this.#slugs.size - 1;
    this.#codes.set(code, { id, name, slug, ownerId, manifest, createdAt: this.#now() });
    return redirect(manifest.redirect_url, { code, state });
  }

  convert(code: string, world: World, { web }: Origins): Answer {
    const found = this.#codes.get(code);
    this.#codes.delete(code);
    if (!found || found.createdAt + CODE_LIFETIME <= this.#now()) return problem(404, "Not Found");
    const { id, name, slug, ownerId, manifest, createdAt } = found;
    const owner = world.account(ownerId);
    const createdText = new Date(createdAt).toISOString();
    return {
      status: 201,
      body: {
        id,
        slug,
        node_id: Buffer.from(`App:${id}`).toString("base64url"),
        owner: { ...owner, html_url: `${web}/${owner.login}` },
        name,
        description: manifest.description ?? null,
        external_url: manifest.url,
        html_url: `${web}/apps/${slug}`,
        created_at: createdText,
        updated_at: createdText,
        permissions: manifest.default_permissions ?? {},
        events: manifest.default_events ?? [],
        client_id: `Iv1.${randomBytes(8).toString("hex")}`,
        client_secret: newSecret(),
        webhook_secret: newSecret(),
        pem: appKey(),
      },
    };
  }
}

export const manifestRoutes = (manifests: Manifests, world: World): readonly Route[] => [
  {
    service: "web",
    method: "POST",
    path: "/settings/apps/new",
    kind: "manifest_page",
    handle: ({ body, query }) => manifests.page(body.manifest, query.state),
  },
  {
    service: "web",
    method: "POST",
    path: "/settings/apps",
    kind: "manifest_creation",
    handle: ({ body, query }) => manifests.create(body, query.state, world.consent()),
  },
  {
    service: "api",
    method: "POST",
    path: "/app-manifests/{code}/conversions",
    kind: "manifest_conversion",
    handle: ({ params, origins }) => manifests.convert(String(params.code), world, origins),
  },
];
