# Spike T-147: nonce CSP, console guard and `Host` check in one `proxy.ts`

Requirement: NR-011. Design: ADR-0006, architecture §8. Date: 2026-12-24. Base commit: `3f9d661`.

## Result

**T-011 can build the approved design in one `proxy.ts`. The policy of ADR-0006 works unchanged.** A production build ran in Chrome with no CSP violation on pages, streamed pages, error pages, not-found pages and redirects.

| Question of the task                                        | Answer                                                                                   |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Does a production page run with a nonce CSP, no violation?   | Yes, if every page renders dynamically (§1, §2)                                          |
| Does the guard catch a late rejection?                       | Yes. It also catches errors thrown in `proxy.ts` (§4)                                    |

Five points do not work by themselves:

1. **A wrong configuration does not stop `web`.** An error thrown in `instrumentation.ts` leaves the process running, and it answers 500 to everything. `instrumentation.ts` must call `process.exit(1)` (§4). For T-012.
2. **The image optimiser breaks under the `Host` check.** Set `images: { unoptimized: true }` (§5).
3. **Next.js answers some requests before `proxy.ts`:** slash redirects and `TRACE`. `skipTrailingSlashRedirect: true` closes one of the three cases (§5).
4. **The theme script does not run on some error and not-found pages.** A small client component must set the class again (§3). For T-035.
5. **`global-error.tsx` replaces the root layout,** so it gets neither the theme script nor that component (§3). For T-108.

## How it was tried

- Next.js 16.5.3, React 19.3.1, radix-ui 1.9.1, Sonner 2.0.8, Recharts 3.11.3, Node.js 24.24.0, the installed Google Chrome 159.0.8154.112 driven by Playwright. Nothing was downloaded.
- A clone of the repository in a scratch directory, with trial routes. No trial code is committed.
- `next build`, then `next start -H 127.0.0.1 -p 43000` with `DEVBOARD_ENV=production`, `APP_URL=https://localhost:43443` and fake values. Section 6 repeats it with the standalone server.
- Three scripts gave the output below: `nonce.mjs` fetches a page and counts script tags with the nonce of the response header; `host.mjs` writes raw HTTP requests to a socket; `browser.mjs` loads pages in Chrome through a local TLS proxy and records `securitypolicyviolation` events and console messages. Output is shortened to the columns that matter.

**Not tried:** the development build and its `'unsafe-eval'`; the HSTS rule for `localhost`; Firefox and Safari; Caddy itself; the header `Cache-Control: private, no-store` of signed-in API responses.

## 1. The nonce reaches every script

`proxy.ts` puts the policy on the request, where Next.js reads the nonce, and on the response, where the browser reads it.

```text
$ node nonce.mjs /plain /ui /stream /fail /failstream /nf /nfstream /unknown /redir /redirstream
/plain           200 OK                     csp=yes scripts=12 withNonce=12 inline=4 preload=1/1
/ui              200 OK                     csp=yes scripts=15 withNonce=15 inline=4 preload=1/1
/stream          200 OK                     csp=yes scripts=15 withNonce=15 inline=7 preload=1/1
/fail            500 Internal Server Error  csp=yes scripts=8  withNonce=8  inline=3 preload=1/1
/failstream      200 OK                     csp=yes scripts=15 withNonce=15 inline=7 preload=1/1
/nf              404 Not Found              csp=yes scripts=8  withNonce=8  inline=3 preload=1/1
/nfstream        200 OK                     csp=yes scripts=15 withNonce=15 inline=7 preload=1/1
/unknown         404 Not Found              csp=yes scripts=12 withNonce=12 inline=4 preload=1/1
/redir           307 Temporary Redirect     csp=yes scripts=8  withNonce=8  inline=3 preload=1/1
/redirstream     200 OK                     csp=yes scripts=15 withNonce=15 inline=7 preload=1/1
```

`/fail` throws, `/nf` calls `notFound()`, `/redir` calls `redirect()`, and the `…stream` routes do it inside `Suspense` after the first bytes. `/unknown` has no route. A root layout that throws gave the same result (`scripts=8 withNonce=8`).

In Chrome, with the recommended configuration of §7:

```text
$ node browser.mjs
/ui            200 violations=0 hydrated=true url=/stream {"count":"count 1","line":true,"sonnerPos":"fixed","img":1}
/stream        200 violations=0 hydrated=true url=/stream "slow done"
/fail          500 violations=0 hydrated=true url=/fail "error boundary"
/failstream    200 violations=0 hydrated=true url=/failstream "error boundary"
/nf            404 violations=0 hydrated=true url=/nf "not found page"
/nfstream      200 violations=0 hydrated=true url=/nfstream "not found page"
/unknown       404 violations=0 hydrated=true url=/unknown "not found page"
/redir         200 violations=0 hydrated=true url=/stream "slow done"
/redirstream   200 violations=0 hydrated=true url=/stream "slow done"
/plain         500 violations=0 hydrated=true url=/plain "global error"      (root layout throws)
/control       200 violations=3 hydrated=true url=/control "injected code ran: no"
    VIOLATION x2 script-src-elem inline
    VIOLATION x1 script-src-attr inline
```

`/ui` clicks through a Radix dialog, menu, popover, select, tooltip and scroll area, a Sonner toast and a Recharts tooltip, and then follows a `Link`. `/control` proves that the probe sees violations: its HTML holds a script without a nonce, an `onerror` attribute and a `javascript:` link, and none of them ran.

A client cannot choose the nonce. The request headers `Content-Security-Policy: script-src 'nonce-attacker'` and `x-nonce: attacker` did not reach the page (`client-sent nonce used: false`), and two requests got two nonces.

**Trap for the E2E test.** A script that a trusted script adds with `createElement("script")` is allowed by `'strict-dynamic'`, inline ones too. A negative control must therefore be in the HTML of the server, as in `/control`.

## 2. Every page must be dynamic

The root layout reads `cookies()` for the theme and `headers()` for the nonce. That made every page dynamic, `/_not-found` too: `next build` marks them all `ƒ`. No page needs `export const dynamic`.

With a layout that reads neither, the same pages are static and do not work at all:

```text
$ next build      (static layout)
├ ○ /_not-found   ├ ○ /plain   ├ ○ /ui   ├ ○ /stream
$ node nonce.mjs /plain /unknown
/plain           200 OK          csp=yes scripts=16 withNonce=0  cc="s-maxage=31536000"
/unknown         404 Not Found   csp=yes scripts=16 withNonce=0
$ node browser.mjs /unknown
/unknown         404 violations=16 themeScript=false hydrated=false
```

**Risk:** `next build` gives no warning. If the layout stops reading the request, the build passes and the pages are dead. The E2E test of T-011 must load a page and the not-found page in a browser.

**Cost**, 1,000 requests one after the other on the development machine, after 300 to warm up:

| `/plain`                       | p50     | p95     |
| ------------------------------ | ------- | ------- |
| Dynamic, with nonce            | 2.54 ms | 4.53 ms |
| Static, from the cache         | 0.59 ms | 3.65 ms |
| `/file.txt` through `proxy.ts` | 0.63 ms | 3.31 ms |

So about 2 ms per page here, and no page cache. ADR-0001 already accepts this. The measure is of an almost empty page, not of DevBoard's queries.

## 3. Theme script and inline styles

**Scripts.** The policy needs no `'unsafe-inline'`. The theme script runs with `nonce={nonce}`, where the layout reads the nonce from the request header `x-nonce`.

**Gap:** when a page throws or calls `notFound()` before the first byte, Next.js sends an empty shell and React builds the page in the browser. React does not run an inline script that it creates there. With the theme `system` and a dark desktop, the page stays light:

| Page (dark desktop)            | Only the script | Script and layout effect |
| ------------------------------ | --------------- | ------------------------ |
| `/plain`, `/stream`, `/unknown` | dark            | dark                     |
| `/fail` (500), `/nf` (404)     | **light**       | dark                     |
| Root layout throws             | **light**       | **light**                |

The smallest fix is a client component in the root layout. The shell is empty, so nothing is painted in the wrong theme first.

```tsx
"use client";
export function ThemeSync({ system }: { system: boolean }) {
  useLayoutEffect(() => {
    if (!system) return;
    const { matches } = matchMedia("(prefers-color-scheme: dark)");
    document.documentElement.classList.toggle("dark", matches);
  }, [system]);
  return null;
}
```

`global-error.tsx` has its own `<html>` and needs its own solution, for example the same effect.

**Styles.** Three stricter policies were tried on `/ui`:

| `style-src`                                                                   | Violations | Effect                                                                               |
| ----------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------ |
| `'self' 'unsafe-inline'` (ADR-0006)                                           | 0          | Works                                                                                |
| `'self' 'nonce-…'`                                                            | 16         | The run failed: the chart could not be hovered                                       |
| `'self' 'nonce-…'` with `style-src-attr 'unsafe-inline'`                      | 7          | Sonner is not positioned (`"sonnerPos":"static"`), Radix styles are missing           |
| `'self'` with `style-src-elem 'self' 'unsafe-inline'`                         | 9          | The run failed: the chart could not be hovered                                       |

Both halves are needed, so **`style-src 'self' 'unsafe-inline'` is the smallest exception that works with the installed libraries as they are.** `style` attributes come from the server HTML. The refused `<style>` elements came from Sonner, the Radix scroll area, and `react-remove-scroll` (dialog, menu, select). A nonce must not be added to `style-src`: Chrome then ignores `'unsafe-inline'`, and `'self' 'unsafe-inline' 'nonce-…'` gave the same 16 violations.

A stricter policy is not possible today without work on the libraries: the published Sonner 2.0.8 module contains the word `nonce` 0 times. The follow-up in ADR-0006 stays right.

## 4. Runtime, configuration and console guard

`proxy.ts` runs in Node.js, in the same process as the pages. The runtime cannot be configured there ([proxy reference](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#runtime)).

```text
$ node q.mjs /proxyinfo        (answered by proxy.ts itself)
{"runtime":"nodejs","node":"24.24.0","pid":1123236,"configModuleLoads":2,"host":"localhost:43443",…,"guarded":true}
$ cat .next/server/functions-config-manifest.json
"/_middleware": { "runtime": "nodejs", "matchers": [ { "regexp": "^.*$", … } ] }
```

**`platform/config` can be imported,** `server-only` included. `next build` does not evaluate it: a build with an empty environment ends with exit code 0. `proxy.ts` and `instrumentation.ts` are separate bundles, so the module loads twice (`configModuleLoads: 2`) and its cache is not shared. The files with secrets are read twice; the result is the same.

**The console guard belongs in `instrumentation.ts` only.** It replaces the methods of the global `console`, which `proxy.ts` shares. It is installed before `proxy.ts` loads, so it also withheld a `console.log` at the top of that file. Six routes each printed one marker:

```text
$ grep -c MARKER server.log
6      guard off: proxy module load, page error, stream error, route error, throw in proxy.ts, late rejection
0      guard on
$ tail server.log              (guard on)
{"guard":"error","class":"Error","digest":"3777630379"}
{"guard":"unhandledRejection","class":"Error"}
```

**A wrong configuration does not stop the server.** `GITHUB_CLIENT_ID` is left empty:

```text
$ next start        (register() throws ConfigError)
✓ Ready in 153ms
/plain 500 Internal Server Error      /healthz 500 Internal Server Error
still running
$ next start        (register() catches it and calls process.exit(1))
Wrong configuration of web:
- GITHUB_CLIENT_ID is missing
exit 1
```

The first result is the same with and without the guard. With the guard, the log does not name the variable, because the guard withholds the message. T-012 must print `ConfigError.message` itself, which is safe because it never holds a value, and then exit:

```ts
// instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  (await import("./platform/logging/console-guard")).install(); // the name is T-012's choice
  const { ConfigError, getConfig } = await import("./platform/config");
  try {
    getConfig("web");
  } catch (error) {
    const reason = error instanceof ConfigError ? error.message : "The configuration check failed.";
    process.stderr.write(`${reason}\n`);
    process.exit(1); // Next.js would keep running and answer 500.
  }
}
```

Class names are minified in a production build: `ConfigError` was logged as `gf`. A serialiser must use `error.name` for our own errors and not `constructor.name`.

## 5. The `Host` check

```text
$ node host.mjs                (APP_URL=https://localhost:43443)
right host                           200        evil host + good X-Forwarded-Host    421
upper case                           200        good host + evil X-Forwarded-Host    200
unknown host                         421        evil host + Forwarded                421
right host, no port                  421        two Host headers, good first         200
right host, wrong port               421        two Host headers, evil first         421
right host as prefix                 421        evil host + x-middleware-subrequest  421
trailing dot                         421        evil host + x-middleware-next        421
userinfo in Host / comma list        421        evil host, HEAD / OPTIONS / POST     421
empty Host                           421        evil host, RSC prefetch              421
missing, HTTP/1.0                    421        evil host, websocket upgrade         421
missing, HTTP/1.1                    400 (Node.js itself)
```

The scenario of NR-011, with `APP_URL=https://devboard.example`: `DEVBOARD.example:443`, `devboard.example` and `DevBoard.Example` gave 200; `devboard.example:80`, `devboard.example:43443` and `localhost` gave 421. `/healthz` gave 200 for all of them.

`proxy.ts` must read the `Host` header. It must not use `request.nextUrl.host` or `request.url`: for `Host: evil.test` the latter was `http://localhost:43000/…`. It must not trust `X-Forwarded-Host` either: Next.js fills it from `Host` if it is missing, and otherwise passes on what the client sent (`"host":"evil.test","xfh":"spoof.test"`).

### Which paths `proxy.ts` sees

Without a `matcher` it sees everything below. With a foreign host, each gave 421: `/_next/static/…` (existing and missing files), `/_next/image`, files of `public/`, `/favicon.ico`, `/api/…`, unknown paths, `/_next/data/…`, `/%`, `/plain.rsc` and segment prefetch paths. **T-011 should export no `matcher`.** The one in the Next.js examples leaves out `/api` and static files, and so would leave them out of the `Host` check.

Next.js answers these before `proxy.ts`, so they have no 421 and no security headers:

| Request                                  | Default                   | With `skipTrailingSlashRedirect: true` |
| ---------------------------------------- | ------------------------- | -------------------------------------- |
| `/plain/`                                | 308 to `/plain`           | Seen by `proxy.ts`: 200 or 421         |
| `//plain`, `/a//b`                       | 308 to `/plain`, `/a/b`   | The same 308                           |
| `GET http://evil.test/plain` (full URL)  | 308 to the same URL       | The same 308                           |
| `TRACE`, any path                        | 500, no page              | The same 500                           |

- The 308 answers hold no data, and their path has a single slash at the start, so `//evil.test/` and `/\evil.test/` both lead to `/evil.test/` on the same host. Browsers do not send a full URL to a server that is not their proxy.
- `TRACE` fails with `TypeError: 'TRACE' HTTP method is unsupported` in Next.js. It is refused, but with 500 and the text `Internal Server Error`; a cookie that was sent did not come back. `proxy.ts` cannot change that.
- `headers()` in `next.config.ts` does not reach these answers either; it was tried.

### Image optimiser

`/_next/image` with the **right** host fails for local images: `421 … "url" parameter is valid but internal response is invalid`. The optimiser asks the server again with an empty header list (`headers: {}` in `next/dist/server/image-optimizer.js`), and the `Host` check refuses that. Do not allow a missing `Host` for it. With `images: { unoptimized: true }` the image loads (`"img":1`) and `/_next/image` gives 404.

DevBoard loses nothing: avatars come straight from `avatars.githubusercontent.com` under `img-src`. It also removes the code behind several advisories of §6.

### `/healthz` and `/readyz`

They pass through `proxy.ts`, which skips only the `Host` check for these two exact paths. They still get the headers. The container health check can call `http://127.0.0.1:<port>/healthz` with that address as `Host`. `/healthz?x=1` is exempt; `/HEALTHZ`, `/%68ealthz` and `/healthz/../plain` gave 421. With `skipTrailingSlashRedirect`, `/healthz/` is not exempt.

## 6. Known problems of this version

Read on 2026-12-24 from the [published advisories](https://github.com/vercel/next.js/security/advisories) (87) through the GitHub API, and from the npm tags. **16.5.3 is the latest release, and every advisory names a first patched version below it.** The newest fixes are in 16.5.2.

| Advisory                                                       | Problem                                                | Fixed in | For DevBoard                                   |
| -------------------------------------------------------------- | ------------------------------------------------------ | -------- | ---------------------------------------------- |
| GHSA-v3w4-h9c5-whmh (CVE-2026-154809)                          | Bypass of query matchers with repeated parameters      | 16.5.2   | No matcher                                     |
| GHSA-6gpp-xcg3-4w24 (CVE-2026-64642)                           | Bypass with Turbopack and one `i18n` locale            | 16.2.11  | Do not set `i18n` in `next.config.ts`          |
| GHSA-267c-6grr-h53f, GHSA-26hh-7cqf-hhc6                       | Bypass through segment prefetch paths                  | 16.2.6   | Tried in §5: 421                               |
| GHSA-492v-c6pp-mqqv (CVE-2026-44574)                           | Bypass through injected route parameters               | 16.2.5   | Pages check the owner themselves               |
| GHSA-ffhc-5mcf-pf4q (CVE-2026-44581)                           | Script injection through malformed nonces              | 16.2.5   | `proxy.ts` always overwrites the header        |
| GHSA-f82v-jwr5-mffw (CVE-2025-29927)                           | Bypass with `x-middleware-subrequest`                  | 15.2.3   | Tried in §5: 421                               |

Bypasses of this layer return regularly. This confirms the rule of the architecture: **`proxy.ts` is no authorisation.** Every page and route calls `requireOwner()`.

**Open issue [86122](https://github.com/vercel/next.js/issues/86122):** users report that `proxy.ts` does not run in production, some of them with `output: "standalone"` and webpack. It did not happen here with either bundler:

```text
$ next build --turbopack | --webpack; node .next/standalone/server.js      (same output for both)
localhost:43443  /plain    200 proxy=1 csp=true        evil.test  /plain    421
localhost:43443  /healthz  200 proxy=1 csp=true        evil.test  /healthz  200
MARKER lines: 0
```

The cause is not settled in the issue, so the `Host` test should also run against the finished image (T-022), whatever output it uses.

## 7. What T-011 should build

```ts
// proxy.ts, no `config` export
const EXEMPT_FROM_HOST_CHECK = new Set(["/healthz", "/readyz"]);
const appUrl = new URL(getConfig("web").appUrl);

export function proxy(request: NextRequest) {
  const isAllowed = normaliseHost(request.headers.get("host"), appUrl.protocol) === appUrl.host;
  if (!isAllowed && !EXEMPT_FROM_HOST_CHECK.has(request.nextUrl.pathname)) {
    return new Response(null, { status: 421 });
  }
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const policy = contentSecurityPolicy(nonce);
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy); // Next.js reads the nonce here
  headers.set("x-nonce", nonce); // for the theme script in the root layout
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response; // plus the other headers of ADR-0006
}
```

```ts
// platform/http/security-headers.ts: lower case, without the default port of the scheme
const PLAIN_HOST = /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/i;

export function normaliseHost(host: string | null, protocol: string): string | undefined {
  if (!host || !PLAIN_HOST.test(host)) return undefined;
  const url = `${protocol}//${host}`;
  return URL.canParse(url) ? new URL(url).host : undefined;
}
```

The pattern comes first because `new URL("https://evil.test@localhost")` has the host `localhost`.

```ts
// next.config.ts
images: { unoptimized: true },
skipTrailingSlashRedirect: true,
```

`next.config.ts` is not in the file list of T-011. The conductor must allow it there or give it to another task.

## 8. Compared with the approved documents

Nothing approved is impossible. ADR-0006 needs no change. Three sentences are stricter or simpler than what Next.js does. The approved text was not changed.

| Approved text                                                                            | Reality                                                                             | Smallest proposal                                                                                                                        |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture §8 and NR-011: `421` for every foreign `Host`, except two paths              | `//x`, a full URL and `TRACE` are answered before the check, with no data            | Accept it and add "and answers that Next.js gives before `proxy.ts`" at the next change. Caddy, which serves only its own site, is in front |
| T-011 test: "TRACE is refused"                                                           | Refused with 500, not 405                                                           | Test that the status is 400 or higher and that no request header comes back                                                              |
| Architecture §8: "a small nonced script sets it before first paint"                      | Not on error shells                                                                 | T-035 adds `ThemeSync`; T-108 handles `global-error.tsx`                                                                                  |
