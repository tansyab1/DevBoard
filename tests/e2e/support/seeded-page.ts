import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface Seed {
  readonly body: string;
  readonly head?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** Serves one page of a harness test on this machine, with real response headers, while `visit` runs. */
export async function withSeededPage(
  { body, head = "", headers = {} }: Seed,
  visit: (url: string) => Promise<void>,
): Promise<void> {
  const html = `<!doctype html><html lang="en"><head><title>Seeded</title>${head}</head><body>${body}</body></html>`;
  const server = createServer((request, response) => {
    const isPage = request.url === "/";
    response.writeHead(isPage ? 200 : 404, { "Content-Type": "text/html", ...headers });
    response.end(isPage ? html : "");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await visit(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
