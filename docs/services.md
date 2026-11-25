# Services: how NeuralGTR is split up

NeuralGTR runs as a few separate services, each with one job, its own container and only the
network access that job needs. This page explains the split and why it stops where it does.
[security.md](security.md) covers how each piece is protected.

```
                         ┌──────────── edge network (internet access) ───────────────┐
browser ── https ──> Caddy ──> web     (product: chat, account, sharing)  ──> searxng ──> the web
  (example.com)        │        │                                          ──> Modal GPU (model)
                       │        └── models network (internal) ──> model (CPU llama-server)
                       │                                       ──> embed (embeddings)
admin ── https ─────> Caddy ──> admin   (admin console)  admin network (internal)
  (admin.example.com)                │
                       web, admin ───┴── data network (internal) ──> db (Postgres, pg-data volume)
```

| Service | What it does | Reaches |
| --- | --- | --- |
| `db` | Postgres: accounts, usage, shared chats, synced data ([accounts.md](accounts.md#database)) | nothing (internal `data` network) |
| `caddy` | HTTPS for both hosts, certificates, security headers, the admin IP allowlist | `web`, `admin`, Let's Encrypt |
| `web` | the product: chat UI, account pages, sharing, the model and search proxies | `model`, `embed`, `searxng`, the Modal GPU, web pages (SSRF-guarded) |
| `admin` | the admin console on `admin.<domain>`: users, invites, reports, audit log, settings | the database volume only |
| `model`, `embed` | llama-server on the CPU: the fallback chat model and document-search embeddings | nothing (internal network) |
| `searxng` | web search (self-hosted metasearch) | search engines |
| Modal GPU | the fast chat model, scales to zero (deploy/modal/gtr_gpu.py) | nothing but its key-protected API |

Training (`neuralgtr train`, `sft`) and the Python API server (`neuralgtr serve`) run separately
on whatever machine trains or serves; they are not part of the hosted stack.

## On Modal only

Without the Oracle VM ([hosting.md](hosting.md#modal-only)) the same pieces fold into two Modal
apps: `neuralgtr-web` (one CPU container with the web app on its public port and SearXNG on
127.0.0.1, `NEURALGTR_SURFACE=all`) and `neuralgtr` (the GPU). There is no CPU model, no
embeddings server and no Caddy; Modal terminates HTTPS. The product/console split below then
rests on sign-in alone ([security.md](security.md#single-host)).

## Product and admin console are separate

Large products keep their staff tools away from the customer-facing app: a different host
(`admin.example.com`), a different deployment, separate sign-ins, stricter access. NeuralGTR does
the same with one image and a switch, `NEURALGTR_SURFACE` (`web/src/lib/surface.ts`):

| `NEURALGTR_SURFACE` | Serves | Used by |
| --- | --- | --- |
| `all` (default) | everything on one host, `/admin` included | local development (`npm run dev`) |
| `app` | the product; `/admin` and `/api/admin/*` answer 404 | the `web` container |
| `admin` | `/` is the console, plus `/login`, sign-in and `/api/admin/*`; everything else 404 | the `admin` container |

What the split gives:

- **Separate origins.** Browsers keep cookies and scripts per host, so a bug in the chat (say,
  injected script in a rendered reply) can't read or use the console's session, and the console
  never runs any of the chat's code.
- **Separate sessions.** Sessions are tagged with the surface they were made on (database
  migration 3). A product session is refused by the console and the other way round, so a stolen
  chat cookie is worth nothing there. Console sessions end after an hour idle and 12 hours at most.
- **Stronger sign-in.** Only admins can sign in to the console, and only with two-step sign-in on
  (`NEURALGTR_ADMIN_MFA`, `required` on the hosted stack).
- **Separate process and network.** The `admin` container holds no model or search key and sits on
  an internal network that reaches nothing; a crash or overload in the chat doesn't take the
  console down, and the other way round.
- **Its own front door.** Caddy can limit `admin.<domain>` to your own addresses
  (`ADMIN_ALLOW_IPS`), and refuses `/admin` paths on the product host before they reach the app.

Both containers use one Postgres database, the `db` service, on an internal `data` network that
only they join. Whichever starts first runs the migrations (an advisory lock keeps it to one).

## Why not more microservices

"Microservices" means many small services, each with its own database, talking over the network.
Large companies use them when many teams must ship independently and each part must scale on its
own. They also cost a lot: network calls instead of function calls, a service registry,
distributed tracing, data kept consistent across databases, and more to deploy and watch.

NeuralGTR splits where the work really differs, which is what those companies did first:

- **Already separate services:** the model servers (GPU and CPU), embeddings, search, HTTPS, and
  now the admin console. These differ in hardware, scaling and trust, so they are apart.
- **Kept together:** accounts, usage, sharing and the chat routes. They share one small database
  and one team; splitting them would add network hops and failure modes without making anything
  safer or faster on one VM.

The code is already laid out so the next split is cheap when it is needed
(`web/src/lib/server/accounts/`, `.../sharing/`, `lib/search/` each sit behind their own module).
When to split further:

| Trigger | Next step |
| --- | --- |
| More than one web replica (more traffic than one VM) | move the in-memory rate limits to Redis and shared-chat live updates to Redis or Postgres `LISTEN/NOTIFY` (the database is already Postgres); then web replicas scale freely |
| Search load hurts chat latency | run the search layer (`lib/search`, page fetching) as its own service |
| Several teams or separate release cycles | an accounts service with its own API that `web` and `admin` call |
