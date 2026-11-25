# Security

How NeuralGTR protects its users, its admin console and its servers, what was checked, and what
is still open. Accounts have their own detailed section ([accounts.md](accounts.md#security-design));
the service layout is in [services.md](services.md).

## What we protect, and from whom

| Asset | Threat | Main defenses |
| --- | --- | --- |
| Accounts and sessions | password guessing, phishing, stolen cookies, cross-site requests | scrypt, rate limits (per IP and per account), httpOnly SameSite cookies, origin checks, passkeys, two-step sign-in, password re-check before adding a sign-in method |
| The admin console | anyone reaching it, a product bug or session used against it | own host and process, admin-only strong sign-in (passkey or two-step; a password-only session is refused), separate short sessions, IP allowlist, strict CSP |
| Shared chats | reading them from the database or a backup | AES-256-GCM at rest (`NEURALGTR_DATA_KEY`), encrypted backups |
| Synced chats, projects, memories | reading them from the database or a backup | AES-256-GCM per user key, itself encrypted with `NEURALGTR_DATA_KEY` ([sync.md](sync.md)) |
| Private chats | the server reading them | they never leave the browser |
| Model and GPU credits | someone else using the model servers | key on the Modal GPU, model servers on an internal network, per-account and per-IP limits |
| The VM and its network | the app being used to reach internal services | SSRF guard on page fetching, network segmentation, containers without capabilities |

## Headers

Every response from the web app (`web/next.config.ts`):

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | `frame-ancestors 'none'; object-src 'none'; base-uri 'self'` | no clickjacking, no plugins, no `<base>` hijack |
| `X-Frame-Options` | `DENY` | clickjacking, older browsers |
| `X-Content-Type-Options` | `nosniff` | no MIME sniffing of uploads or API replies |
| `Referrer-Policy` | `strict-origin-when-cross-origin` (`no-referrer` on shared links) | addresses don't leak to other sites |
| `Cross-Origin-Opener-Policy` | `same-origin` | other windows can't script ours |
| `Permissions-Policy` | camera, payment, USB etc. off; microphone and location for our own pages only | features only where used |

The product's content policy stays this short on purpose: the code preview and diagrams run in
sandboxed `srcdoc` frames, which inherit the page's policy, and a preview may load its own scripts
(Mermaid from jsDelivr, or whatever HTML the model wrote). Those frames have no `allow-same-origin`,
so their code can't touch the app, its cookies or its storage.

The admin host adds a strict policy (`adminHeaders` in `web/src/lib/surface.ts`): scripts, styles,
images and requests only from itself, no frames, plus `Cache-Control: no-store` and `noindex`.

Caddy adds `Strict-Transport-Security` (one year) on both hosts, removes the `Server` header,
and caps request bodies (100 MB on the product, 1 MB on the console). Next's `X-Powered-By` is off.

## Network

The hosted stack ([hosting.md](hosting.md)) has four Docker networks:

- `edge` (caddy, web, searxng): internet access, for certificates, search, page fetching and the GPU.
- `admin` (caddy, admin), internal: the console can answer Caddy and, through `data`, reach its database; nothing else.
- `data` (web, admin, db), internal: only the two web containers reach Postgres, which has no
  published port and a generated password (`POSTGRES_PASSWORD`).
- `models` (web, model, embed), internal: the CPU model servers can't reach the internet, and
  nothing but `web` can reach them.

Only Caddy publishes ports (80, 443). App containers run with every Linux capability dropped and
`no-new-privileges`; the web image runs as the `node` user. `.env` is `chmod 600`.

`ADMIN_ALLOW_IPS` relies on Caddy seeing the visitor's address. Docker keeps it for IPv4; if you
reach the VM over IPv6 through Docker's userland proxy, Caddy sees the Docker gateway instead, so
allow-list IPv4 addresses (or put the console behind a VPN such as Tailscale).

## Server-side requests (SSRF)

Web search fetches pages the search engine returned, so a hostile page or result could point at
internal services (`http://model:8080`, the cloud metadata address `169.254.169.254`). The page
fetcher (`web/src/lib/server/web-search.ts`, `lib/search/url-guard.ts`):

- allows only `http(s)` without credentials in the URL, and no local or single-label names;
- resolves the name and refuses it unless **every** address is public: private, loopback,
  link-local, carrier-grade NAT, multicast, and IPv4 hidden inside IPv6 (mapped `::ffff:7f00:1`,
  NAT64 `64:ff9b::`, 6to4 `2002::`, compatible `::a.b.c.d`) are all refused;
- follows redirects by hand and checks every hop again; reads at most 1.5 MB.

One gap remains: the name is resolved twice (check, then fetch), so a DNS server that answers
differently within a second (DNS rebinding) could slip through. The internal networks above limit
what such a request could reach (`web` can still reach `model`, `embed` and `searxng`).

### Provider endpoints (bring your own model)

Requests to a user's AI provider go through `guardedFetch` (`web/src/lib/server/providers/endpoint.ts`):
the same address checks as the page fetcher, and redirects are refused instead of followed, so a
provider address can't bounce the server into its own network. `NEURALGTR_LOCAL_PROVIDERS=1` turns
the private-address check off for self-hosted and desktop installs only; never set it on a shared
server. The DNS-rebinding gap above applies here too.

API keys and extra header values saved to an account are encrypted with AES-256-GCM under the
user's own key, with the row's identity as associated data; they are never logged or sent back to
the browser (listings show the last four characters and the header names). Keys kept on the device
arrive in a request header, are used for that request only and are never stored. Header names that
would change the request itself (`Host`, `Cookie`, `Content-Length`, ...) are refused. Details:
[providers.md](providers.md).

## Checks done (2026-11-24)

- **Account review (2026-11-25):** added passkeys ([accounts.md](accounts.md#passkeys)) and fixed
  three gaps:
  - **Fixed:** someone who knew a password could restart sign-in again and again to keep guessing
    the 6-digit code (5 tries per attempt, limited only per IP and email). Now 10 wrong codes per
    account in 15 minutes pause the code step, whatever the IP.
  - **Fixed:** starting two-step setup needed no password, so a borrowed session could turn it on
    with its own authenticator and lock the owner out. Setup, and adding or removing a passkey,
    now ask for the password.
  - **Fixed:** admin calls checked that the *account* had two-step on, not how the *session*
    signed in. Sessions now record their method, and the console takes only passkey or two-step
    sessions.
  - `npm audit`: 0 vulnerabilities after adding `@simplewebauthn/server` and `/browser`.

- **Dependency audit (2026-11-25, weekly update check):** `npm audit` 0 vulnerabilities; `pip-audit` no
  known vulnerabilities.
- **Dependency audit:** `npm audit` 0 vulnerabilities (KaTeX forced to the app's version with an
  npm `overrides` entry, since the math plugins pinned an older one); `pip-audit` on the Python
  lockfile: none known. Re-run both before releases.
- **Fixed:** the two-step sign-in's last step never set the session cookie (the JSON helper
  dropped `Headers` objects), so accounts with two-step on could not finish signing in.
- **Fixed:** the SSRF guard took `::ffff:7f00:1` (127.0.0.1 written in IPv6 hex) for a public
  address; a DNS name answering with it would have passed.
- **Verified by hand:** product and console hosts serve only their routes; a product session is
  refused by the console and the other way round; the console refuses admins without two-step
  sign-in and non-admins; cross-site writes get 403; the console page runs under its strict policy
  without errors.

## Known gaps

- **No email:** no verification email and no self-service password reset; admins hand out links.
- **One web process per surface:** rate limits live in memory. Fine on one VM; replicas need Redis.
- **Guests in `optional` mode** have per-minute limits but no daily limit (hosting.md).
- **`neuralgtr serve`** (the Python API) has no key of its own; it listens on 127.0.0.1 by default.
  Put it behind a proxy with a key before exposing it.
- **Single host on Modal:** see [Modal-only hosting](#single-host).
- **Secrets** live in the Modal secrets `neuralgtr-web` and `neuralgtr-api-key`, or in
  `deploy/oracle/.env` on the VM. A secrets manager (Oracle Vault) would be
  the next step if more people get access to the VM.

<a id="single-host"></a>
## Modal-only hosting: one host

On Modal ([hosting.md](hosting.md#modal-only)) the product and the admin console share one host
(`NEURALGTR_SURFACE=all`), because Modal's free plan has no custom domains and a function exposes
one port. What still holds there:

- the console needs a **strong sign-in**, a passkey or two-step (`NEURALGTR_ADMIN_MFA=required`
  is enforced on `all` too), and console sessions end after an hour idle;
- origin checks, rate limits, the security headers and the strict policy on `/admin` pages;
- SearXNG listens on 127.0.0.1 inside the container and the GPU only accepts the API key.

What is lost compared with the Oracle split: a separate origin (a script injected into the chat
runs on the same origin as `/admin`), a separate process and network for the console, and the
Caddy IP allowlist. Before the site is shared widely, move to a host with its own domains
(the Oracle setup or a custom domain) to get the split back.

## Reporting a problem

Tell the owner directly rather than opening a public issue. Rotate `NEURALGTR_API_KEY` (Modal
secret and `.env`) and sign everyone out (Admin → Users → Sign out everywhere) if a key or the
database may have leaked. `NEURALGTR_DATA_KEY` can't be rotated without re-encrypting shared chats and every user's sync key.
