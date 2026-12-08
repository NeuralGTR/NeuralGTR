# Services: how NeuralGTR is split up

NeuralGTR runs as a few separate services, each with one job. They are hosted on Modal
([hosting.md](hosting.md)). This page explains the split and why it stops where it does.
[security.md](security.md) covers how each piece is protected.

```
browser ── https ──> Modal web container (neuralgtr_web.py)
                     ├─ web: Next.js (product + /admin)  ──> Modal GPU (gtr_gpu.py, the model)
                     │                                    ──> hosted Postgres (accounts database)
                     │                                    ──> web pages (SSRF-guarded)
                     └─ SearXNG on 127.0.0.1:8888 ──> search engines
```

| Service | What it does | Reaches |
| --- | --- | --- |
| `web` | the product and the admin console: chat UI, account pages, sharing, the console (on `admin.<domain>`), first-party [usage statistics](../product/analytics.md), the model and search proxies | the GPU, SearXNG, the database, web pages (SSRF-guarded) |
| SearXNG | web search (self-hosted metasearch), in the web container on 127.0.0.1 only | search engines |
| Modal GPU | the chat model, scales to zero (`deploy/modal/gtr_gpu.py`); each hosted open model is its own GPU app | nothing but its key-protected API |
| Postgres | accounts, usage, shared chats, synced data ([accounts.md](../product/accounts.md#database)), with a hosted provider | nothing |

Modal terminates HTTPS. In the planned split the web app moves to Heroku with Cloudflare in front, which then
terminates HTTPS and caches the website's pages ([hosting.md](hosting.md#cloudflare)). There is no CPU fallback model and no embeddings server (document search
ranks by keywords). Training (`neuralgtr train`, `sft`) and the Python API server
(`neuralgtr serve`) run separately on whatever machine trains or serves; they are not part of the
hosted stack.

## Product and admin console are separate

Large products keep their staff tools away from the customer-facing app: a different host
(`admin.example.com`), a different deployment, separate sign-ins, stricter access. NeuralGTR can
do the same with one image and a switch, `NEURALGTR_SURFACE` (`web/src/lib/surface.ts`). On Modal
the free plan has no custom domains, so it runs `all` on one host and the split rests on sign-in
alone ([security.md](security.md#single-host)); a host with its own domains can run the image
twice, once per surface:

| `NEURALGTR_SURFACE` | Serves | Used by |
| --- | --- | --- |
| `all` (default) | everything on one host, `/admin` included | local development, Modal |
| `app` | the product: the website at `/`, the app at `/app` ([addresses](../product/web.md#addresses)); `/admin` and `/api/admin/*` answer 404 | a product container on its own host |
| `desktop` | the product only, like `app` but without the website (`/` redirects to `/app`), and only for the desktop app's own window (per-launch secret header, loopback host) | the server inside NeuralGTR Desktop ([desktop.md](../product/desktop.md)) |
| `docs` | the public docs site only: `/` is the docs home, `/<slug>` a page, plus its robots.txt, sitemap.xml and llms.txt; everything else 404 ([docs-site.md](../product/docs-site.md#serving)). An `app` or `all` process also serves the docs this way for requests to the docs host (`NEURALGTR_DOCS_URL`) | a docs container on `docs.<domain>`, or the product's own |
| `admin` | `/` is the console (and its sections, `/users/<id>`, `/system`, ...), plus `/login`, sign-in and `/api/admin/*`; everything else 404 | a console container on `admin.<domain>` |

What the split gives, when run on two hosts (or on two host names, below):

- **Separate origins.** Browsers keep cookies and scripts per host, so a bug in the chat (say,
  injected script in a rendered reply) can't read or use the console's session, and the console
  never runs any of the chat's code.
- **Separate sessions.** Sessions are tagged with the surface they were made on (the `sessions.surface`
  column). A product session is refused by the console and the other way round, so a stolen
  chat cookie is worth nothing there. Console sessions end after an hour idle and 12 hours at most.
- **Stronger sign-in.** Only staff can sign in to the console, and only with two-step sign-in on
  (`NEURALGTR_ADMIN_MFA`, `required` on the hosted stack).
- **Separate process.** A console container needs no model or search key; a crash or overload in
  the chat doesn't take the console down, and the other way round.

- **No access to the other servers.** The console's System page shows the model, search and
  embedding servers' error rates and response times, but the console never calls them: the
  product records each call as it makes it and writes the counts to the database, where the
  console reads them ([admin.md](../product/admin.md#system-health)).

Both surfaces use one Postgres database. Whichever starts first runs the migrations (an advisory
lock keeps it to one).

## One process, several hosts

A host with custom domains doesn't need a second container for the console: one `app` (or `all`) process
answers every host name and picks the surface per request, the way it already serves the docs host
(`hostSurface` in `web/src/lib/surface.ts`, called by `web/src/proxy.ts`):

| Request's host | Surface |
| --- | --- |
| the host of `NEURALGTR_ADMIN_URL` (`admin.<domain>`; `admin.localhost:<port>` locally) | `admin` |
| the host of `NEURALGTR_DOCS_URL` (`docs.<domain>`) | `docs` |
| any other | the process's own (`app`) |

The proxy writes the chosen surface into a request header, `x-neuralgtr-surface`, replacing any copy the
browser sent, and server code reads it with `requestSurface()` (`web/src/lib/server/request-surface.ts`).
So the admin host gets everything an `admin` container would: its own sessions, two-step sign-in, the
console's stricter headers, and 404 for every product page; the product host still answers 404 for
`/admin` and `/api/admin/*`. What it doesn't get is a separate process: a crash takes both down. The
hosted stack runs this way on Heroku ([hosting.md](hosting.md#the-admin-host)).

## Why not more microservices

"Microservices" means many small services, each with its own database, talking over the network.
Large companies use them when many teams must ship independently and each part must scale on its
own. They also cost a lot: network calls instead of function calls, a service registry,
distributed tracing, data kept consistent across databases, and more to deploy and watch.

NeuralGTR splits where the work really differs, which is what those companies did first:

- **Already separate services:** the model servers (GPU), search, the database and HTTPS, and
  the admin console when it has its own host. These differ in hardware, scaling and trust, so they are apart.
- **Kept together:** accounts, usage, sharing and the chat routes. They share one small database
  and one team; splitting them would add network hops and failure modes without making anything
  safer or faster on one container.

The code is already laid out so the next split is cheap when it is needed
(`web/src/lib/server/accounts/`, `.../sharing/`, `lib/search/` each sit behind their own module).
When to split further:

| Trigger | Next step |
| --- | --- |
| More than one web replica (more traffic than one container) | move the in-memory rate limits to Redis and shared-chat live updates to Redis or Postgres `LISTEN/NOTIFY` (the database is already Postgres); then web replicas scale freely |
| Search load hurts chat latency | run the search layer (`lib/search`, page fetching) as its own service |
| Several teams or separate release cycles | an accounts service with its own API that `web` and `admin` call |
