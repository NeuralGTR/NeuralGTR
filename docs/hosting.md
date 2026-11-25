# Hosting NeuralGTR for free

How to run the whole app (web UI, web search, the model) on free cloud tiers, without the Mac.
There are two ways:

| | [Modal only](#modal-only) (recommended) | [Oracle VM + Modal GPU](#oracle-vm-and-modal-gpu) |
| --- | --- | --- |
| Accounts needed | Modal | Oracle Cloud and Modal |
| Web app, SearXNG | one small Modal CPU container | Oracle Always Free ARM VM (4 OCPU, 24 GB) |
| Model | Modal L4 GPU (A10G when no L4 is free), scales to zero | the same GPU, plus a slow CPU copy on the VM as fallback |
| Document search | keyword only (BM25) | keywords plus embeddings |
| Admin console | `/admin` on the same host, two-step sign-in required | its own host, `admin.<domain>` |
| Address | `https://<workspace>--neuralgtr.modal.run` | your own domain or `<ip>.sslip.io` |
| Cost | Modal's Starter credits (about $30 a month when this was written) | the same; the VM is free |

Modal only is the default because an Oracle account isn't always possible to get (ARM capacity
and sign-up checks). The Oracle setup stays below as the alternative.

Files: [`deploy/modal/neuralgtr_web.py`](../deploy/modal/neuralgtr_web.py) (web app + SearXNG),
[`deploy/modal/gtr_gpu.py`](../deploy/modal/gtr_gpu.py) (the model), [`deploy/oracle/`](../deploy/oracle)
(Docker Compose, Caddyfile, `setup.sh`), [`web/Dockerfile`](../web/Dockerfile).
[services.md](services.md) explains the pieces; [security.md](security.md) the protections.

## Content rules for this channel

Both providers' terms forbid hosting obscene material (checked 2026-11-10):

- **Modal** Terms of Service: customer content must not contain "indecent or obscene
  material", nothing illegal; use is for the customer's own service (we may not resell or give
  third parties direct access to Modal itself, which is why only our web app holds the key).
- **Oracle** Cloud Services Agreement / Acceptable Use Policy: no material that is "false,
  defamatory, harassing or obscene"; Oracle may remove content or suspend the account. Always
  Free resources that sit idle may be reclaimed.

So the hosted deployment sets `NEURALGTR_CONTENT_POLICY=no-explicit` (set in
`deploy/modal/neuralgtr_web.py` and the default in `deploy/oracle/.env.example`): the chat route adds one system instruction asking for
non-graphic replies on sexual topics, while sex education, health, relationships and romance
stay allowed (`web/src/lib/content-policy.ts`). This is a setting of this distribution channel
only, as AGENTS.md requires: local use leaves it unset and stays refusal-free, the model and its
data are unchanged, and the CSAM block is always on everywhere. The owner chose this on
2026-11-10 (docs/decisions.md).

## Modal only

```
browser ── https ──> Modal web container (neuralgtr_web.py) ──> Modal L4 GPU (gtr_gpu.py)
                     ├─ web: Next.js on :3000 (the only public port)
                     ├─ SearXNG on 127.0.0.1:8888 (web search, not reachable from outside)
                     └─ accounts database: a hosted Postgres (NEURALGTR_DATABASE_URL)
```

### What runs where

- **Web container** (`neuralgtr_web.py`, app `neuralgtr-web`): 1 CPU core and 2 GB, at most
  one container (`max_containers=1`: rate limits and shared-chat live updates are kept in its
  memory), stopped 15 minutes after
  the last request. Its image is built from the **committed** code (`git archive HEAD web
  searxng`) at deploy time, so uncommitted work in the checkout never ships: commit first.
- **SearXNG** runs in the same container with `searxng/settings.yml`, installed from its git
  repository at image build time (requirements first, then the package without build isolation,
  the way SearXNG's own docs install it).
- **GPU** (`gtr_gpu.py`): unchanged, see [Modal GPU](#2-modal-gpu).

### Database

The accounts database (accounts, sessions, usage, shared chats, synced data) is Postgres
([accounts.md](accounts.md#database)). The container's disk is thrown away when it stops, so the
database lives with a hosted Postgres provider that has a free tier, such as Neon or Supabase:
create a database there and put its connection string (with `sslmode=require`) in the secret as
`NEURALGTR_DATABASE_URL`. The web app creates its tables on first start. Backups are the
provider's (most free tiers keep a short restore window); `pg_dump "$URL" -Fc > neuralgtr.dump`
makes your own copy. Check the provider's terms first, and keep in mind that it can read the
account rows (emails, usage); shared chats and synced data stay encrypted with
`NEURALGTR_DATA_KEY` ([decisions.md](decisions.md#postgres-for-the-account-database-2026-11-25)).

An earlier Modal deploy kept SQLite on the volume `neuralgtr-data`. To move it:
`uvx modal volume get neuralgtr-data neuralgtr.db .`, then
`cd web && NEURALGTR_DATABASE_URL='postgres://...' node scripts/sqlite-to-postgres.mts ../neuralgtr.db`
before the first deploy with the new secret. The volume can be deleted afterwards.

### Setup

From the repository root (the Modal CLI runs through `uvx`; nothing to install into the project).
`modal setup` opens Modal's sign-in in your browser.

```bash
uvx modal setup
```

1. The GPU model. The v6 fine-tune is the recommended model:

   ```bash
   uvx modal secret create neuralgtr-api-key NEURALGTR_API_KEY=$(openssl rand -hex 32)
   uvx modal volume create neuralgtr-models
   uvx modal volume put neuralgtr-models exports/gtr-1-9b-ft-chat-v6-gguf/gtr-1-9b-ft-chat-Q4_K_M.gguf /
   uvx modal deploy deploy/modal/gtr_gpu.py   # serves gtr-1-9b-ft-chat by default
   ```

   The deploy prints the GPU's URL, `https://<workspace>--neuralgtr-gpu.modal.run`.
   Modal may add the region to it, as in `https://<workspace>--neuralgtr-gpu.us-east.modal.run`;
   use the URL the deploy prints.
   `uvx modal secret list` doesn't show values, so keep the key: the web app needs the same one.

2. The web app's secret. Use the same API key as step 1, your own email for admin, the connection
   string of your hosted Postgres ([Database](#database)), and two new random keys. Losing
   `NEURALGTR_DATA_KEY` loses every shared chat and all synced data, so keep a copy somewhere safe:

   ```bash
   uvx modal secret create neuralgtr-web \
     NEURALGTR_API_URLS='https://<workspace>--neuralgtr-gpu.modal.run#gtr-1-9b-ft-chat' \
     NEURALGTR_API_KEY=<the key from step 1> \
     NEURALGTR_DATABASE_URL='postgres://<user>:<password>@<host>/<db>?sslmode=require' \
     NEURALGTR_DATA_KEY=$(openssl rand -hex 32) \
     SEARXNG_SECRET=$(openssl rand -hex 32) \
     NEURALGTR_ADMIN_EMAILS=<your email>
   ```

3. Deploy the web app (commit your changes first; this takes a few minutes the first time):

   ```bash
   uvx modal deploy deploy/modal/neuralgtr_web.py
   ```

   The site is at `https://<workspace>--neuralgtr.modal.run`. Sign up with the admin email
   right away, then turn on two-step sign-in in Account → Security before opening `/admin`.

After pulling or committing new code, run step 3 again. To change a setting in the secret, run
`uvx modal secret create neuralgtr-web ... --force` with all values, then deploy again.

### Settings

`neuralgtr_web.py` sets `NEURALGTR_SURFACE=all`, `NEURALGTR_ADMIN_MFA=required`,
`NEURALGTR_CONTENT_POLICY=no-explicit`, `NEURALGTR_ACCOUNTS=optional` and the SearXNG URL; the
rest comes from the secret ([Web app settings](#web-app-settings-for-hosting)). Change
`ENV` in the file for the others (e.g. `NEURALGTR_ACCOUNTS=required`).

### Differences from the Oracle setup

- **No CPU fallback.** The first message after a quiet spell waits about a minute while the GPU
  starts, and once the month's credits are used up replies fail until next month.
- **One host.** Modal's free plan has no custom domains and exposes one port per function, so
  the admin console is `/admin` on the product host instead of `admin.<domain>`. It still needs
  an admin account with two-step sign-in, but it shares the origin with the chat
  ([security.md](security.md#single-host)).
- **No embeddings server**: document search in chats ranks by keywords only (BM25), which works
  but finds fewer passages when the wording differs.
- **No monitor or nightly-backup scripts**: Modal shows logs and usage in its dashboard, and the
  container backs up the database itself.

### Credits

**GPUs need a card on file** (checked 2026-11-25): without a payment method Modal refuses every
GPU, L4 and T4 alike ("Please add a payment method to use L4 GPU functions"), even inside the free
credits; CPU functions run without one. To stay within the credits with a card added, set a
**Workspace budget** (Usage & Billing → Workspace budget) at the monthly credit amount, so usage
stops there instead of being charged ([Modal: budgets](https://modal.com/docs/guide/budgets)).

While awake, the web container costs about $0.06 an hour (1 core and 2 GB at Modal's CPU and
memory prices) and the L4 about $0.80 an hour. The web container sleeps 15 minutes after the
last visit and the GPU 2 minutes after the last reply, so $30 covers roughly 30 hours of chatting
a month. Check Modal's pricing page; it changes.

### Custom domain later

The site stays on `*.modal.run` for now. For production, give it its own domain: Modal's Team
plan supports custom domains, or put the web app on another host (the Oracle setup below, or any
VM with Docker) and keep the GPU on Modal.

### A second model (experimental)

A bigger open model can run next to GTR as its own Modal app and URL, listed in the picker as
experimental (not fine-tuned by NeuralGTR, [web.md](web.md#experimental-models)). It scales to zero on
its own, so it uses credits only while someone chats with it. The GGUF is downloaded on a Modal CPU
straight into the volume (volume storage is free up to 1 TiB a month):

```bash
uvx modal run deploy/modal/gtr_gpu.py::fetch --url https://huggingface.co/HauhauCS/Qwen3.5-35B-A3B-Uncensored-HauhauCS-Aggressive/resolve/main/Qwen3.5-35B-A3B-Uncensored-HauhauCS-Aggressive-IQ4_XS.gguf --name Qwen3.5-35B-A3B-Uncensored-HauhauCS-Aggressive-IQ4_XS.gguf
APP=neuralgtr-exp LABEL=neuralgtr-exp-gpu MODEL_ID=qwen3.5-35b-a3b \
  MODEL_FILE=Qwen3.5-35B-A3B-Uncensored-HauhauCS-Aggressive-IQ4_XS.gguf CTX=65536 KV_POOL=131072 PARALLEL=4 \
  uvx modal deploy deploy/modal/gtr_gpu.py
```

Qwen3.5-35B-A3B is a mixture of experts: 35B parameters, about 3B used per token, so it runs on the
same 24 GB L4 (A10G fallback) at a similar speed to the 9B. IQ4_XS (18.7 GB) leaves room for a
131K-token KV pool (its KV cache, like the 9B's, lives only in the full-attention layers, about
10 KB a token at q8_0); vision is off to keep that room. If it runs out of memory at start,
halve both. Add its URL after GTR's in `NEURALGTR_API_URLS`
(`https://<workspace>--neuralgtr-exp-gpu.modal.run#qwen3.5-35b-a3b@65536`), so GTR stays first.

### Check after the first deploy

- **Client addresses:** per-IP guest limits read `X-Forwarded-For`
  (`web/src/lib/server/accounts/http.ts`). Sign in on `/admin` and check that the sessions list
  shows real addresses; if they are all empty, guests share one limit.
- Run the load test against the GPU URL ([Modal GPU](#2-modal-gpu)) and record the numbers.
- First numbers (2026-11-25, GTR v6 Q4_K_M on one L4, one chat): about 41 tok/s straight from the
  GPU and about 31 tok/s through the web app. After the GPU had scaled to zero, the first
  reply took about 10 s plus loading the model. A request without `NEURALGTR_API_KEY` gets 401.

## Oracle VM and Modal GPU

The alternative: everything except the GPU on an Oracle Cloud Always Free VM.

| Piece | Where | Free tier |
| --- | --- | --- |
| Web app, SearXNG, embeddings, HTTPS, a CPU copy of the model | Oracle Cloud Always Free ARM VM | 4 OCPU, 24 GB RAM, 200 GB disk, no time limit |
| The model on a GPU (fast replies) | Modal, scales to zero | monthly free credits on the Starter plan |

The web app sends each chat to the Modal GPU first. While the GPU is waking, after the free
credits run out, or when Modal is down, it falls back to the CPU copy on the VM, which is slow
(a few words a second) but always there. Nothing is paid unless you add a card to Modal.

```
browser ── https ──> Caddy ──> web (Next.js) ──┬──> Modal L4 GPU  (llama-server, first choice)
                     (Oracle VM)               ├──> model: CPU llama-server (fallback)
                       │                       ├──> embed: Qwen3-Embedding (document search)
                       │                       └──> searxng (web search)
admin.<domain> ────────┴──> admin (the admin console, same image; database only)
```

## 1. Oracle VM

1. Create an Oracle Cloud account (a card is asked for verification; Always Free resources are
   not charged). Pick a home region close to you; ARM capacity is often short in popular
   regions, and "out of capacity" means try again later or another availability domain.
2. Create a compute instance: image **Ubuntu 24.04** (or newer), shape **VM.Standard.A1.Flex**
   with **4 OCPU, 24 GB**, a 100-200 GB boot volume, and your SSH public key.
3. In the instance's subnet, open the security list's ingress for TCP **80** and **443**
   from `0.0.0.0/0` (SSH 22 is already open).
4. On the VM, get the code (the repository is private: use `gh auth login` and `gh repo clone`,
   or copy a checkout over with `rsync`), then:

   ```bash
   deploy/oracle/setup.sh                 # or: deploy/oracle/setup.sh chat.example.com
   ```

   It installs Docker, opens ports 80/443 in the VM's firewall, writes `deploy/oracle/.env`
   (domain `<public-ip>.sslip.io` unless you pass your own, a random model API key and
   SearXNG secret), downloads the model GGUF (`MODEL_URL`) and the embedding model, and starts
   everything. Caddy gets the HTTPS certificate on its own. The site is at
   `https://<domain>` once the model has loaded (`sudo docker compose logs -f model`).

Settings live in `deploy/oracle/.env` (see `.env.example`); after changing it run
`sudo docker compose up -d` in `deploy/oracle/`. After pulling new code, run `setup.sh` again
(it keeps `.env` and the models, rebuilds and restarts).

**Model on the VM:** `MODEL_ID` / `MODEL_FILE` / `MODEL_URL`. The default is the third-party
HauhauCS Qwen3.5-9B Q4_K_M (5.6 GB) from Hugging Face. To serve the GTR fine-tune instead,
copy its GGUF into `deploy/oracle/models/` (e.g. `scp`), set `MODEL_ID=gtr-1-9b-ft-chat` and
`MODEL_FILE` to its name. 32K context per chat (`CTX`) by default, from a 64K pool (`KV_POOL`);
the CPU reads prompts at only tens of tokens a second, so a long one takes minutes; search replies take noticeably longer than on the GPU. No images on
the CPU (no mmproj) and no Whisper server: the mic button uses the browser's own recognizer.

<a id="context"></a>**Context per chat:** llama-server splits `-c` evenly between its parallel
slots unless the KV cache is unified, so the old `-c 16384 --parallel 2` gave each chat only 8K.
Both servers now use one shared pool (`--kv-unified`, `KV_POOL` tokens) from which each chat
may take up to `CTX` (`--kv-unified-per-slot`). The web app reads that per-chat limit from
`/v1/models` (`meta.n_ctx`) and sizes attachments and search results to it. A server declared
with `url#id` in `NEURALGTR_API_URLS` (the Modal GPU) is never asked, so the limit comes from
the CPU server (32K) even when the GPU answers; letting the declaration carry the context is
still to do.

## 2. Modal GPU

From the repository root on any computer (the Modal CLI runs through `uvx`; nothing to install
into the project):

```bash
uvx modal setup                                                     # log in once
uvx modal secret create neuralgtr-api-key NEURALGTR_API_KEY=<NEURALGTR_API_KEY from deploy/oracle/.env>
uvx modal volume create neuralgtr-models
uvx modal volume put neuralgtr-models <path>/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf /
MODEL_ID=qwen3.5-9b-hauhau MODEL_FILE=Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf \
  uvx modal deploy deploy/modal/gtr_gpu.py
```

Without `MODEL_ID` and `MODEL_FILE` the deploy serves GTR (`gtr-1-9b-ft-chat-Q4_K_M.gguf`, which must
be in the volume). Pass them on every redeploy of another model, or the GPU starts without one.

`MODEL_ID`, `MODEL_FILE`, `MMPROJ_FILE` (images), `CTX`, `KV_POOL`, `PARALLEL` and `MAX_GPUS`
(see below) can be set in front of `modal deploy`; `MODEL_ID` must be the same as on the VM, or fallback has nothing to fall
back to. The deploy prints the URL, `https://<workspace>--neuralgtr-gpu.modal.run`. Put it
first in the VM's `.env`, with `#<model id>` after it so the web app never wakes the GPU just
to list models:

```bash
NEURALGTR_API_URLS=https://<workspace>--neuralgtr-gpu.modal.run#qwen3.5-9b-hauhau,http://model:8080
```

and run `sudo docker compose up -d`.

**GPU type:** an L4, or an A10G (also 24 GB, roughly $1.10 an hour) when Modal has no L4 free;
without the fallback, chats wait until an L4 frees up. `GPUS=L4` in front of `modal deploy` turns
it off.

How it spends credits: an L4 costs roughly $0.80 per hour of running time (check Modal's
pricing page), so the free credits are a few dozen GPU-hours a month. The GPU only runs while
chats come in: the first message after a quiet spell waits about a minute for it to start (the web
app waits up to 5 minutes for the model to load instead of failing, `LOADING_WAIT_MS`), and
it stops 2 minutes after the last request (`SCALEDOWN` in `gtr_gpu.py`). `MAX_GPUS` (default 1)
caps how many GPUs Modal may start under load; each one bills separately. Once the credits are
used up Modal refuses requests and the web app answers from the CPU copy until next month. The
server only accepts requests carrying the key (`llama-server --api-key`), which only the web
app has.

**Many users at once.** One GPU serves `PARALLEL` replies (default 8) at the same time:
llama-server's continuous batching puts every running reply into the same forward pass, so
eight chats cost little more GPU time than one (decoding a 9B model is limited by memory
bandwidth, not arithmetic). The replies share one KV-cache pool of `KV_POOL` tokens (default
524,288, q8_0, about 8.6 GB of the 24 GB L4 next to the 5.6 GB model), and each may use up to
`CTX` of it (default 262,144, everything Qwen3.5-9B was trained to). The pool holds two chats
at the full 256K, or one long document chat beside several short ones. What llama-server does when the pool is
completely full is not tested yet. Request number `PARALLEL+1` waits in Modal's queue. Measure it after each deploy:

```bash
NEURALGTR_API_KEY=<key> uv run scripts/serve/loadtest.py --url https://<workspace>--neuralgtr-gpu.modal.run --users 1,4,8
```

It prints the first-token wait and tokens per second per chat and in total at each level; if
the 8-user first-token wait is too long, lower `PARALLEL` or raise `MAX_GPUS`. Per-account rate
limits in the web app ([accounts.md](accounts.md)) keep one account from filling every slot.
Not yet measured on the L4: record the numbers here after the first deploy.

## 3. Monitoring

`setup.sh` installs two cron jobs. `deploy/oracle/monitor.sh` runs every 5 minutes. It
checks that every container is running and passes its healthcheck (web, admin, model and
embed have one in `docker-compose.yml`), and restarts any that fail. It also checks that
`https://<domain>/` answers 200 and `https://admin.<domain>/login` 200 (or 404 when
`ADMIN_ALLOW_IPS` leaves the VM out), that the disk is under 85% full and that at least 1 GB of
memory is free, and that last night's backup exists. Container logs are capped at 3 x 10 MB per
service, so they can't fill the disk.

- `ALERT_URL` in `.env`: the script POSTs the problem text there once when it starts and once
  when it clears (an [ntfy.sh](https://ntfy.sh) topic URL works as-is and reaches a phone app).
- `HEARTBEAT_URL`: pinged every run while everything is fine. Point it at a dead man's switch
  (e.g. a free healthchecks.io check with a 10-minute grace period). That is the only way to hear
  about the VM itself being down, which no script on it can report.
- `deploy/oracle/monitor.sh --status` prints the checks without restarting or alerting.
- llama-server's Prometheus metrics (`--metrics`, `/metrics` on the compose network and on
  Modal) count tokens, running requests and KV-cache use, if you later add a dashboard.

## 4. Backups

`deploy/oracle/backup.sh` runs nightly at 03:30 (and by hand any time). It dumps the accounts
database (the `db` Postgres container: accounts, settings, usage, shared chats, synced data) with
`pg_dump` while the site runs, which gives a consistent snapshot even mid-write. Together with `.env` (the keys and secrets) it goes into
`deploy/oracle/backups/neuralgtr-<time>.tar.gz`, and the last `BACKUP_KEEP_DAYS` (14) are kept.
Models and images are not backed up; `setup.sh` downloads and builds them again.

- `BACKUP_PASSPHRASE` encrypts each archive (`.tar.gz.enc`, AES-256 via openssl). Keep the
  passphrase somewhere other than the VM.
- `BACKUP_REMOTE` copies each archive off the VM with rclone. A backup that only lives on the VM
  dies with it. Oracle Object Storage is free up to 20 GB: run `rclone config` once (S3-compatible,
  with a customer secret key from the Oracle console), then set e.g. `BACKUP_REMOTE=oos:neuralgtr-backups`.
- Restore: `deploy/oracle/backup.sh --restore backups/neuralgtr-<time>.tar.gz[.enc]`. It stops
  the web app, puts the database back with `pg_restore --clean` and starts it again. The archive's `env` file is not
  restored automatically; copy it to `.env` yourself if the VM is new.

## Web app settings for hosting

The same environment variables as local use (`web/.env.example`), plus:

| Variable | What it does |
| --- | --- |
| `NEURALGTR_API_URLS` | servers in order of preference; a model served by several is tried in that order, the next one taking over on a network error, a 5xx, 429 or 402 reply (`web/src/lib/model-servers.ts`). `url#id[;id]` declares a server's models instead of asking it, `url#id@32768` its context too (the smallest of a model's servers is used) |
| `NEURALGTR_API_KEY` | bearer token sent to every model server |
| `NEURALGTR_CONTENT_POLICY` | `no-explicit` for this channel; unset locally |
| `NEURALGTR_ACCOUNTS` | `optional` (guests chat, accounts get usage and limits) or `required` (sign-in before chatting); [accounts.md](accounts.md) |
| `NEURALGTR_DATABASE_URL` | the Postgres accounts database ([accounts.md](accounts.md#database)); `docker-compose.yml` points it at the `db` container, Modal takes it from the secret |
| `NEURALGTR_DATA_KEY` | key for shared chats and synced account data on the server ([sharing.md](sharing.md), [sync.md](sync.md)); `setup.sh` writes one into `.env`. Losing it loses every shared chat and all synced data, so the `.env` backup matters |
| `NEURALGTR_GEOCODER_URL` | city lookup for Settings → Location → Detect; OpenStreetMap's Nominatim by default (1 request a second, cached), `off` to turn it off |
| `NEURALGTR_ADMIN_EMAILS` | your email, so you are the admin; set it before the URL is public, otherwise the first sign-up becomes admin |
| `ADMIN_ALLOW_IPS` | addresses allowed to reach `admin.<domain>`, space-separated CIDRs (e.g. `203.0.113.7/32`); empty = everyone. Others get a 404 from Caddy |
| `NEURALGTR_ADMIN_MFA` | `required` (default): the console needs a strong sign-in, a passkey or the two-step code |
| `NEURALGTR_PASSKEY_RP_ID` | set by `docker-compose.yml` to `$DOMAIN`, so passkeys made on the product also work on `admin.<domain>` ([accounts.md](accounts.md#passkeys)) |

<a id="admin-console"></a>**Admin console:** `https://admin.<domain>`, a second container (`admin`)
from the same image ([accounts.md](accounts.md#admin-console)). With sslip.io the name works at
once; with your own domain add a DNS record for `admin.<domain>` pointing at the VM (Caddy gets
its certificate when the name resolves). Before the first visit: sign in on the product, turn
on two-step sign-in in Account → Security, then sign in on the console.

The accounts database is Postgres in the `db` container (data in the `pg-data` volume, password
`POSTGRES_PASSWORD` in `.env`, generated by `setup.sh`); `backup.sh` dumps it every night
([Backups](#4-backups)). An install from before 2026-11-25 kept SQLite in the `web-data` volume:
`setup.sh` copies it into Postgres once and renames the file to `neuralgtr.db.moved`.

## Not done yet

- **Guests have no daily limit:** in `optional` mode anyone with the URL can chat. Guests are
  held per IP to the per-minute and concurrent-reply limits ([accounts.md](accounts.md#usage-and-limits)),
  but daily limits only cover signed-in accounts. Switch to `NEURALGTR_ACCOUNTS=required` before sharing the link
  widely, since every visitor spends the GPU credits.
- Chats, projects and memory live in each visitor's browser, as locally; the server keeps
  accounts, sessions, usage counts and the chats people share (encrypted, [sharing.md](sharing.md)).
