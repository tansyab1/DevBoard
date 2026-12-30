# ADR-0006: Untrusted content, sanitising and CSP

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: IF-6 with F-20, F-23 to F-25 (`openspec/changes/implementation-findings-m0`, `openspec/changes/document-gaps-m0`). Then accepted with the answer "yes": the added protections of the parse process (`openspec/changes/open-questions-2026-12-29`) |
| Deciders | Architecture stage (BMAD architect role, autopilot). The DevBoard maintainer can revise it |

## Context
DevBoard shows Markdown, titles, links and avatars that other people wrote. NFR-7 requires a sanitised pipeline, safe parsers, a 1 MB file limit and a CSP with nonces and no `unsafe-inline` scripts. The design does not load images from repository Markdown (A-UX8) and loads avatars from `avatars.githubusercontent.com` (A-UX5).

## Options considered

**Where Markdown is rendered**

| Option | Pros | Cons |
|---|---|---|
| **A. In the worker, at sync time; store safe HTML** | Page reads stay fast. A hostile file cannot slow the web process | Needs a re-render when the pipeline changes |
| B. In the web process, per request | No stored HTML | A slow 1 MB file blocks page rendering |
| C. In the browser | No server cost | Ships a parser and sanitiser to the client. Costs bundle size and trust |
| D. GitHub's `body_html` | No parser needed | Keeps GitHub's own image and markup choices, so it must be sanitised again. Not available for all files |

**Avatars**

| Option | Pros | Cons |
|---|---|---|
| **A. Browser loads from GitHub's avatar host** | No proxy, no image storage | GitHub sees the owner's IP address when avatars load |
| B. Same-origin image proxy | Hides the owner's IP | A new outbound fetch path, cache and storage to secure. The owner is already a GitHub user |

**Inline styles**

| Option | Pros | Cons |
|---|---|---|
| **A. `style-src 'self' 'unsafe-inline'`** | Works with the approved components | Weaker against injected CSS |
| B. Style nonce | Stricter | Breaks approved libraries: Sonner 2.0.8 inserts a `<style>` element and has no nonce option, and TanStack Virtual positions rows with `style` attributes |

## Decision
**Markdown pipeline** (`platform/markdown`, worker only), in this order:
1. `remark-parse` and `remark-gfm`.
2. `remark-rehype` without `allowDangerousHtml`, so raw HTML in the source is dropped.
3. DevBoard transforms:
   - images and media become the link "Image: alt text (opens external site)";
   - headings are demoted to start at `h3`;
   - relative links resolve to the file on `github.com` at the synced commit;
   - links keep only `https:`, `http:` and `mailto:`, and get `target="_blank"` and `rel="noopener noreferrer"`.
4. `rehype-sanitize` runs **last**, with an allow-list of text, list, table, code and link elements. There is no `style`, no event handler, no `iframe`, `form` or `svg`. `id` values get a prefix.
5. `rehype-stringify`. The result is stored with `renderer_version`. A version change re-renders from the stored source.

`rehype-sanitize` fills the role that `standards/security.md` §2 gives to DOMPurify. It works on the syntax tree on the server, so no DOM is needed.

**Limits.** Files and release notes over 1 MB are not downloaded or stored; the UI says so. 1 MB is the limit for the download. Large files can reach the 5 seconds earlier. Each parse runs in a process of its own, with a heap limit of 512 MB and no environment variables. The worker ends it with `SIGKILL` after 5 seconds. The built process runs with Node's permission model and may read only the files that it loads (`dist/worker/*`, `node_modules/*`, `package.json`). It can use at most 20 s of processor time (`ulimit`). The worker runs with `--disable-sigusr1`. Node does not call its permission model a protection against malicious code. Hostile code in the process could still use the network and send signals to the worker. Outside a container a parse can outlive a killed worker by up to 20 s of processor time. Any end without an answer gives a code, and the sync goes on. More than 5 MB of HTML gives `failed`.

**Display.** Stored HTML is inserted in one component only, `Prose`. ESLint forbids `dangerouslySetInnerHTML` elsewhere, except in one place that holds only our own fixed text: the nonced theme script in `app/layout.tsx`, where only `<script>` may use it. Titles, names and descriptions are plain React text.

**Structured files**

| File | Parser | Rules |
|---|---|---|
| `.devboard.yml` | `yaml`, core schema, no custom tags, alias limit 0 | Strict Zod schema. Unknown keys are reported with their line number (S3 copy). Link URLs must be `https:` or `http:` |
| `workflow/state.json`, `package.json` | `JSON.parse` | Zod schema. Only known fields are kept |
| `pyproject.toml` | `smol-toml` | Only `[project].name` |

GitHub responses pass a Zod schema too, and only listed fields are stored. This drops sensitive extras such as `temp_clone_token`.

**Avatars.** The URL is stored only if its scheme is `https:` and its host is exactly `avatars.githubusercontent.com`. Otherwise the initials fallback shows.

**Production CSP**, set per request in `proxy.ts`:

```text
default-src 'none';
script-src 'self' 'nonce-<random>' 'strict-dynamic';
style-src 'self' 'unsafe-inline';
img-src 'self' https://avatars.githubusercontent.com;
font-src 'self';
connect-src 'self';
manifest-src 'self';
form-action 'self';
base-uri 'none';
object-src 'none';
frame-ancestors 'none';
upgrade-insecure-requests
```

- A development build (`NODE_ENV=development`) adds `'unsafe-eval'` to `script-src`, which React needs there. `upgrade-insecure-requests` is left out when `APP_URL` is `http`, which production refuses.
- Sign-in starts with a link, not a form, so `form-action` can stay `'self'`.
- Other headers: `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and a `Permissions-Policy` that turns off camera, microphone, geolocation, payment and USB. HSTS `preload` is left out, because it affects the self-hoster's whole domain. HSTS is not sent when the host is `localhost`, because it would force HTTPS on every other local project.
- Signed-in pages and API responses send `Cache-Control: private, no-store`.

**Outbound hosts.** Server code uses one fetch wrapper with a fixed list: `api.github.com`, `github.com` (OAuth token exchange only), `registry.npmjs.org` and `pypi.org`. No URL from repository content is ever fetched. Package names are checked against each registry's name rules and URL-encoded.

**Private repositories (FR-16).** No package name of a private repository is sent to a registry.
- Right before a lookup, `app-enrich` reads `GET /repos/{owner}/{repo}` again. It continues only if the ID matches and the answer says `private: false`. If the read fails, there is no lookup.
- **Public to private:** the sync that sees the change stores `is_private`, sets `lookup_status` to `private_not_checked` and deletes the stored version, in one transaction. A lookup that was already queued stops at the check above.
- **Private to public:** the first sync that sees the change queues `app-enrich`, which looks the version up.
- The API returns no version and no registry link for a private app, so the browser cannot leak the name either.
- One gap remains: a repository made private in the moment between the check and the lookup. Its name was public until then.
- Tests with the fake GitHub and fake registries count registry requests: a private repository, public to private with a lookup already queued, a failed check (0 requests each), and private to public (1 request).

## Consequences
- Positive: script injection must get past the parser, the sanitiser and the CSP. An injected image cannot send data to another host.
- Negative / trade-offs:
  - `style-src 'unsafe-inline'` remains. Source `style` attributes are stripped and `img-src` is narrow, so the remaining risk is low. It is listed for the maintainer in `threat-model.md` §5.
  - Raw HTML in a roadmap file, such as `<details>`, is not shown. "View on GitHub" covers it.
  - FR-30's network capture has two parts. **Server:** every connection of `web` and `worker` goes to a host in the list above, or to its fake in tests. **Browser:** pages load resources only from the instance itself and `avatars.githubusercontent.com`. Pages the owner opens, such as GitHub's sign-in page or a link to an issue, do not count. In CI the containers have no route to the internet, a packet capture records their connections and DNS queries, and Playwright records the browser's requests and answers the avatar host itself. This settles the minor finding in `docs/reports/gates/product.md`.
- Follow-ups:
  - An XSS fixture set runs through the real pipeline in CI (SR-9).
  - Try a style nonce again when Sonner supports one.

## Sources
- Next.js CSP and nonces: https://nextjs.org/docs/app/guides/content-security-policy
- `rehype-sanitize`: https://github.com/rehypejs/rehype-sanitize
- `remark-rehype` and raw HTML: https://github.com/remarkjs/remark-rehype
- Sonner: read from the published 2.0.8 package, https://www.npmjs.com/package/sonner
- `temp_clone_token`: https://docs.github.com/en/rest/repos/repos#get-a-repository
