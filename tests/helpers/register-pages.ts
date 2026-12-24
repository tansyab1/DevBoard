/** What a browser, or another program, does with the pages of `pnpm github:register`. */
import { generateKeyPairSync } from "node:crypto";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { OWNER, VISITOR } from "@/tools/fake-github/app";
import type { FakeGithub } from "@/tools/fake-github/server";
import { APP_PERMISSIONS } from "@/tools/github-app/app-manifest";

interface Page {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
}

/** Not `fetch`, which does not let a caller choose `Host`. */
export function visit(
  address: string | URL,
  { method = "GET", headers = {}, body = "", path = undefined as string | undefined } = {},
): Promise<Page> {
  return new Promise((done, reject) => {
    const options = { method, headers, ...(path !== undefined && { path }) };
    const request = httpRequest(address, options, (response) => {
      let text = "";
      response.on("data", (chunk: Buffer) => (text += chunk.toString()));
      response.on("end", () => {
        done({ status: Number(response.statusCode), headers: response.headers, text });
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

const unescape = (text: string) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");

/** The address and the fields of the only form of a page. */
export function formOf(html: string) {
  const action = unescape(/<form[^>]* action="([^"]+)"/.exec(html)?.[1] ?? "");
  const fields = [...html.matchAll(/<input[^>]* name="(\w+)"[^>]* value="([^"]*)"/g)].map(
    ([, name = "", value = ""]) => [name, unescape(value)],
  );
  return { action, fields: Object.fromEntries(fields) as Record<string, string> };
}

const cookieOf = ({ headers }: Page) => String(headers["set-cookie"]?.[0]).split(";")[0] ?? "";

export const send = (address: string | URL, fields: Record<string, string>) =>
  visit(address, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

export const ADDRESS = /http:\/\/127\.0\.0\.1:\d+\/\?key=[\w-]{43}$/m;
/** The address without its key, which is all that another program can find out by itself. */
export const bare = (address: string) => new URL("/", address).href;

/** Opens the printed address as a browser does: it keeps the cookie and follows the redirect. */
export async function openForm(address: string) {
  const door = await visit(address);
  const cookie = cookieOf(door);
  const { location } = door.headers;
  const page = location ? await visit(new URL(location, address), { headers: { cookie } }) : door;
  return { door, cookie, page };
}

/** Another account of this computer, with an App of its own at GitHub (review W9, H1). */
export async function attackerCode(fake: FakeGithub) {
  fake.control.signIn({ login: VISITOR.login });
  const manifest = JSON.stringify({
    name: "Evil",
    url: "http://localhost:3000",
    redirect_url: "http://127.0.0.1:1/x",
    public: false,
    default_permissions: APP_PERMISSIONS,
  });
  const made = await send(`${fake.urls.web}/settings/apps?state=x`, { manifest, name: "Evil" });
  fake.control.signIn({ login: OWNER.login });
  return String(new URL(String(made.headers.location)).searchParams.get("code"));
}

/** Takes the form and sends the code of the attacker's App in place of the owner's. */
export async function attack(address: string, code: string) {
  const { cookie, page } = await openForm(address);
  const action = formOf(page.text).action;
  const state = URL.canParse(action) ? new URL(action).searchParams.get("state") : null;
  return visit(new URL(`/callback?state=${state}&code=${code}`, address), { headers: { cookie } });
}

/** The settings that the command prints, as `.env` gives them to a process. */
export function printedSettings(output: string): Record<string, string> {
  const lines = [...output.matchAll(/^([A-Z_]+)=(.*)$/gm)];
  return Object.fromEntries(
    lines.map(([, name, value]) => [name, value?.replaceAll("'", "")]),
  ) as Record<string, string>;
}

/** An answer of GitHub whose secrets the test knows, so that it can search for them. */
export const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
export const PEM_LINES = [
  ...PEM.trim().split("\n"),
  ...privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim().split("\n"),
];
export const CLIENT_SECRET = "marker-client-secret";
export const WEBHOOK_SECRET = "marker-webhook-secret";
export const ANSWER = {
  id: 77,
  slug: "my-devboard",
  owner: { id: OWNER.id, login: "marker-login" },
  client_id: "Iv1.marker",
  client_secret: CLIENT_SECRET,
  webhook_secret: WEBHOOK_SECRET,
  pem: PEM,
  permissions: APP_PERMISSIONS,
};

export const withLogin = (login: string) => ({ ...ANSWER, owner: { id: OWNER.id, login } });

/** What the owner's browser does, up to the address to which GitHub sends it back. */
export async function createApp(address: string, webUrl: string) {
  const { cookie, page: first } = await openForm(address);
  const form = formOf(first.text);
  const confirm = formOf((await send(form.action, form.fields)).text);
  const created = await send(new URL(confirm.action, webUrl), confirm.fields);
  const manifest = JSON.parse(form.fields.manifest ?? "") as Record<string, unknown>;
  return { cookie, callback: String(created.headers.location), manifest, first };
}

export const finish = ({ callback, cookie }: { callback: string; cookie: string }) =>
  visit(callback, { headers: { cookie } });
