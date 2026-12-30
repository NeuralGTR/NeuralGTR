# Hosting NeuralGTR for free

How to run the whole app (website, app, docs, web search, the models) on cloud services, without the Mac. The live
setup since 2026-12-01 is a split ([decisions.md](../project/decisions.md#2026-11-30-hosting-split-heroku-a-google-e2-micro-and-modal)):

| Piece | Where |
| --- | --- |
| Website, app and docs | one Heroku **Basic** dyno running [`web/Dockerfile`](../../web/Dockerfile), deployed after CI passes on `main` ([Heroku](#heroku)) |
| Accounts database | **Heroku Postgres** Essential-0 on the same app |
| Web search | SearXNG on a free-tier Google Cloud **e2-micro** ([The SearXNG VM](#the-searxng-vm)) |
| Models | Modal GPUs that scale to zero ([`deploy/modal/gtr_gpu.py`](../../deploy/modal/gtr_gpu.py), [Modal GPU](#modal-gpu)) |
| Address | `https://neuralgtr.com` (and `docs.neuralgtr.com`) through Cloudflare's free plan ([Cloudflare](#cloudflare)) |
| Cost | about $7 a month (dyno) + $5 (Postgres), Modal's monthly credits for the GPUs, $0 for the VM inside Google's free tier |

Everything can also run on Modal alone ([Modal only](#modal-only)): the web app and SearXNG in one CPU container.
[services.md](services.md) explains the pieces; [security.md](security.md) the protections.
An Oracle Cloud VM setup was removed on 2026-11-25 ([decisions.md](../project/decisions.md#2026-11-25-oracle-setup-removed)).

## Contents

- [Content rules for this channel](#content-rules-for-this-channel)
- [Heroku](#heroku)
- [The SearXNG VM](#the-searxng-vm)
- [Modal only](#modal-only)
- [Modal GPU](#modal-gpu)
- [Web app settings for hosting](#web-app-settings-for-hosting)
- [Scheduled chats](#scheduled-chats)
- [Google Cloud billing shut-off](#google-cloud-billing-shut-off)
- [Cloudflare](#cloudflare)
- [Not done yet](#not-done-yet)

## Content rules for this channel

Modal's terms forbid hosting obscene material (checked 2026-11-10):

- **Modal** Terms of Service: customer content must not contain "indecent or obscene
  material", nothing illegal; use is for the customer's own service (we may not resell or give
  third parties direct access to Modal itself, which is why only our web app holds the key).
So the hosted deployment sets `NEURALGTR_CONTENT_POLICY=no-explicit` (set in
`deploy/modal/neuralgtr_web.py`): the chat route adds one system instruction asking for
non-graphic replies on sexual topics, while sex education, health, relationships and romance
stay allowed (`web/src/lib/content-policy.ts`). This is a setting of this distribution channel
only, as AGENTS.md requires: it covers the models this deployment hosts, never a model on the user's own provider key
or their own computer (`policyFor`); local use leaves it unset and adds no instruction, the model and its
data are unchanged, and the CSAM block is always on everywhere. The owner chose this on
2026-11-10 (docs/project/decisions.md). The Heroku app sets it the same way: its replies come from the same Modal GPUs.

## Heroku

The web app runs as one container on a Heroku **Basic** dyno (always on, so the in-process ticker runs
[scheduled chats](#scheduled-chats)), app `neuralgtr` in the US region, with Heroku Postgres Essential-0. Heroku builds
the image itself from [`heroku.yml`](../../heroku.yml) (`web/Dockerfile`, build context `web/`) and sets `PORT`.

```
browser ── https ──> Cloudflare ── https (Origin CA cert) ──> Heroku router ──> web dyno (Next.js)
                                                                                 ├─> Heroku Postgres (accounts)
                                                                                 ├─> search.neuralgtr.com/<secret>/ (SearXNG VM)
                                                                                 └─> Modal GPUs (models)
```

### Setup

Once, with the Heroku CLI logged in (`heroku login`):

```bash
heroku apps:create neuralgtr --stack container --region us
heroku addons:create heroku-postgresql:essential-0 -a neuralgtr   # sets DATABASE_URL, which the app reads
heroku config:set -a neuralgtr \
  NEURALGTR_API_URLS='https://<gpu-url>#<model-id>@<context>,...' NEURALGTR_API_KEY=<same as the Modal secret> \
  NEURALGTR_DATA_KEY=$(openssl rand -hex 32) NEURALGTR_ADMIN_EMAILS=<you> \
  NEURALGTR_SURFACE=app NEURALGTR_ADMIN_URL=https://admin.neuralgtr.com NEURALGTR_APP_URL=https://neuralgtr.com \
  NEURALGTR_PASSKEY_RP_ID=neuralgtr.com NEURALGTR_ADMIN_MFA=required NEURALGTR_ACCOUNTS=optional \
  NEURALGTR_CONTENT_POLICY=no-explicit NEURALGTR_SCHEDULED_CHATS=on NEURALGTR_PHONE_RELAY=on \
  NEURALGTR_SITE_URL=https://neuralgtr.com NEURALGTR_PROXY_HOPS=1 NEURALGTR_BEHIND_CLOUDFLARE=1 \
  NEURALGTR_SEARXNG_URL=https://search.neuralgtr.com/<secret path> PGSSLMODE=no-verify
```

- **`NEURALGTR_DATA_KEY`** encrypts shared chats, synced data and account keys: losing or changing it loses them all.
  Keep a copy in a password manager (`heroku config:get NEURALGTR_DATA_KEY -a neuralgtr`).
- **`PGSSLMODE=no-verify`**: Heroku Postgres requires TLS but signs with its own certificate authority, so node-postgres
  encrypts without checking the certificate, as Heroku's own guide says. The app reads `DATABASE_URL` (which Heroku
  changes when it rotates credentials), so don't copy it into `NEURALGTR_DATABASE_URL`.
- **`NEURALGTR_SURFACE=app`** with **`NEURALGTR_ADMIN_URL`**: one dyno serves the website, the app, the docs (by host,
  `docs.neuralgtr.com`) and the console (by host, `admin.neuralgtr.com`); `neuralgtr.com/admin` answers 404
  ([The admin host](#the-admin-host)).
- **`NEURALGTR_PASSKEY_RP_ID=neuralgtr.com`** binds passkeys to the main domain, so one made on `neuralgtr.com` also
  signs in to the console ([accounts.md](../product/accounts.md#passkeys)).
- Long replies stay open through Heroku's 30-second and 55-second limits ([Cloudflare](#cloudflare)).

### The admin host

The console lives on `admin.neuralgtr.com`, answered by the same dyno, which picks the console by host name
([services.md](services.md#one-process-several-hosts)). To set it up:

1. `heroku domains:add admin.neuralgtr.com -a neuralgtr`, and note its DNS target.
2. In Cloudflare, `CNAME admin → <its target>.herokudns.com`, proxied. The Origin certificate already covers
   `*.neuralgtr.com` ([DNS and the certificate](#dns-and-the-certificate)).
3. `heroku config:set -a neuralgtr NEURALGTR_SURFACE=app NEURALGTR_ADMIN_URL=https://admin.neuralgtr.com NEURALGTR_APP_URL=https://neuralgtr.com NEURALGTR_PASSKEY_RP_ID=neuralgtr.com`.

The console takes only a strong sign-in, so turn on two-step sign-in or add a passkey in Settings → Security before
switching, or nobody can get in. Console sessions are their own (an hour idle, 12 hours at most), so signing in on the
product doesn't sign you in there.

### Deploying on every push

[`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml) deploys after the **CI** workflow passes on a push
to `main`: it pushes exactly the commit CI checked to Heroku's git (`git.heroku.com/neuralgtr.git`), Heroku builds
the image and releases it (the push fails if either fails), then the job waits for `/api/version` to answer. A commit
that fails CI is never deployed, and a newer push cancels an older CI run, so only the newest good commit ships. A push
that changes nothing under `web/` or `heroku.yml` since the commit live on Heroku is not deployed (the job says so and
passes), so docs and desktop commits don't restart the app. It can also be run by hand (**Actions → Deploy → Run
workflow**), which always deploys.

The check and the push are two jobs, and only the push runs in the **`production`** environment, so every real deploy,
and only those, is listed in the repository's **Deployments** with its commit and a link to the site (GitHub creates the
environment on the first deploy). Under **Settings → Environments → production** you can limit deploys to `main` or
require an approval before each one.

It needs one repository secret, **`HEROKU_API_KEY`** (a repository secret rather than an environment one, since the check
reads it too): a long-lived token made for it alone,
`heroku authorizations:create -d "GitHub Actions deploy (neuralgtr)" -S | gh secret set HEROKU_API_KEY`. The app name
can be changed with the repository variable `HEROKU_APP`. Revoke the token with `heroku authorizations:revoke <id>`.

Only the web app deploys this way. The Modal GPUs ([Modal GPU](#modal-gpu)) and the SearXNG VM change rarely and are
deployed by hand; the VM updates SearXNG and Caddy to their latest images on every restart.

Without the workflow, deploy by hand from the repository root: `git push https://git.heroku.com/neuralgtr.git main`
(the Heroku CLI fills in the credentials).

## The SearXNG VM

SearXNG runs on a free-tier Google Cloud **e2-micro** (`searxng`, in a project of its own, zone `us-east1-b`,
Debian 13, 30 GB standard disk) behind Cloudflare at `search.neuralgtr.com`. The project has the
[billing shut-off](#google-cloud-billing-shut-off), so it can't cost money unnoticed.

- **Caddy** answers on 443 with the Cloudflare Origin certificate and passes only `/<secret path>/...` to SearXNG;
  everything else is 404. The secret path is in the web app's `NEURALGTR_SEARXNG_URL` and nowhere else (users see
  "the search engine isn't answering", never the address).
- **Firewall:** 443 only from Cloudflare's IPv4 ranges, SSH only through Google's IAP range (`35.235.240.0/20`); the
  default network's SSH and RDP from anywhere are removed. So the VM can't be reached around Cloudflare.
- [`deploy/searxng/gcp-vm/startup.sh`](../../deploy/searxng/gcp-vm/startup.sh) runs on every boot: Docker, a 1 GB swap
  file, the latest SearXNG and Caddy images. Its settings come from the instance metadata: `searxng-settings`
  ([`deploy/searxng/settings.yml`](../../deploy/searxng/settings.yml)), `search-path`, `tls-cert` and `tls-key`. Its
  own SearXNG secret is made on the VM.

**Create or update it** in Cloud Shell, from `deploy/searxng/gcp-vm/` with `origin.pem`, `origin-key.pem` and
`search-path` beside the script (never in the repository):

```bash
./create.sh PROJECT_ID              # prints the external address for the DNS record
```

Then in Cloudflare: `A search → <address>`, proxied, and a **Bypass cache** rule for the host. Running it again
updates the firewall and metadata and restarts the VM. To look inside:
`gcloud compute ssh searxng --zone us-east1-b --tunnel-through-iap`, then `sudo docker logs searxng`.

**Free tier limits:** one e2-micro in us-east1, us-west1 or us-central1, 30 GB of standard disk and its external
address are free; outbound traffic past 1 GB a month (to North America) is billed, about $0.12 per GB. A search
answer is a few tens of KB, so that is tens of thousands of searches a month; past it, the shut-off would stop the VM.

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
- **SearXNG** runs in the same container with `deploy/searxng/settings.yml`, installed from its git
  repository at image build time (requirements first, then the package without build isolation,
  the way SearXNG's own docs install it).
- **GPU** (`gtr_gpu.py`): unchanged, see [Modal GPU](#modal-gpu). Voice mode wakes it when it
  opens (`/api/models/wake`), so the cold start overlaps the first thing you say.
- **No Whisper:** voice input and voice mode use the browser's speech recognizer here (in Chrome
  that is Google's service, docs/product/web.md#privacy-of-speech-features). The natural voice runs in
  the browser and is unaffected.

### Database

The accounts database (accounts, sessions, usage, shared chats, synced data) is Postgres
([accounts.md](../product/accounts.md#database)). The container's disk is thrown away when it stops, so the
database lives with a hosted Postgres provider that has a free tier, such as Neon or Supabase:
create a database there and put its connection string (with `sslmode=require`) in the secret as
`NEURALGTR_DATABASE_URL`. The web app creates its tables on first start. Backups are the
provider's (most free tiers keep a short restore window); `pg_dump "$URL" -Fc > neuralgtr.dump`
makes your own copy. Check the provider's terms first, and keep in mind that it can read the
account rows (emails, usage); shared chats and synced data stay encrypted with
`NEURALGTR_DATA_KEY` ([decisions.md](../project/decisions.md#2026-11-25-postgres-for-the-account-database)).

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
   right away, then turn on two-step sign-in in Settings → Security before opening `/admin`.

After pulling or committing new code, run step 3 again. To change a setting in the secret, run
`uvx modal secret create neuralgtr-web ... --force` with all values, then deploy again.

### Settings

`neuralgtr_web.py` sets `NEURALGTR_SURFACE=all`, `NEURALGTR_ADMIN_MFA=required`,
`NEURALGTR_CONTENT_POLICY=no-explicit`, `NEURALGTR_ACCOUNTS=optional` and the SearXNG URL; the
rest comes from the secret ([Web app settings](#web-app-settings-for-hosting)). Change
`ENV` in the file for the others (e.g. `NEURALGTR_ACCOUNTS=required`).

### Limits

- **No CPU fallback.** The first message after a quiet spell waits about a minute while the GPU
  starts, and once the month's credits are used up replies fail until next month.
- **One host.** Modal's free plan has no custom domains and exposes one port per function, so
  the admin console is `/admin` on the product host. It needs an admin account with two-step
  sign-in, but it shares the origin with the chat ([security.md](security.md#single-host)).
- **No embeddings server**: document search in chats ranks by keywords only (BM25), which works
  but finds fewer passages when the wording differs.
- **Monitoring and backups are the providers'**: Modal shows logs and usage in its dashboard
  (llama-server's Prometheus metrics are at `/metrics` on the GPU URL if a dashboard is added
  later), and the Postgres provider keeps the database backups ([Database](#database)).

### Credits

**GPUs need a card on file** (checked 2026-11-25): without a payment method Modal refuses every
GPU, L4 and T4 alike ("Please add a payment method to use L4 GPU functions"), even inside the free
credits; CPU functions run without one. To stay within the credits with a card added, set a
**Workspace budget** (Usage & Billing → Workspace budget) at the monthly credit amount, so usage
stops there instead of being charged ([Modal: budgets](https://modal.com/docs/guide/budgets)).

While awake, the web container costs about $0.06 an hour (1 core and 2 GB at Modal's CPU and
memory prices) and the L4 about $0.74 an hour (2026-12-23). The web container sleeps 15 minutes after the
last visit and the GPU 2 minutes after the last reply, so $30 covers roughly 30 hours of chatting
a month. Check Modal's pricing page; it changes.

### Custom domain later

The site stays on `*.modal.run` for now. For production, give it its own domain: Modal's Team
plan supports custom domains, or put the web app on another host (any VM with Docker, using
`web/Dockerfile`) and keep the GPU on Modal. The planned split does the second, with Cloudflare in front
([Cloudflare](#cloudflare)).

### More open models

Open models run each as its own Modal app and URL, listed in the picker under
Hosted open models (made by others, not fine-tuned by NeuralGTR, [web.md](../product/web.md#hosted-open-models)). Each one
scales to zero on its own, so a model nobody is using costs nothing but its file in the volume
(volume storage is free up to 1 TiB a month): the bill follows chat time, not the number of models.
The first message to a sleeping model waits while it loads (about a minute). Every model must fit one
24 GB L4 (A10G fallback) with its chat memory: up to about 31B dense or 35B mixture-of-experts at 4-bit.

| Model id | App / label | File (size) | Vision / video | Context per chat / pool / chats | Sampling |
| --- | --- | --- | --- | --- | --- |
| `qwen4-35b-a3b` | `neuralgtr-exp` / `neuralgtr-exp-gpu` | `Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf` + `-00002` (32.0 GB, ~14 GB of it in RAM) | off / no | 131,072 / 131,072 / 4 | default (Qwen) + `--presence-penalty 1.5` |
| `qwen3.8-27b` | `neuralgtr-qwen27` / `neuralgtr-qwen27-gpu` | `Qwen3.8-27B-UD-IQ4_XS.gguf` (14.4 GB) | on / yes | 131,072 / 131,072 / 4 | default (Qwen) |
| `gemma-4-26b-a4b` | `neuralgtr-gemma` / `neuralgtr-gemma-gpu` | `gemma-4-26B-A4B-it-UD-Q4_K_M.gguf` (16.9 GB) | on / yes | 131,072 / 131,072 / 4 | `--temp 1.0 --top-k 64 --top-p 0.95 --min-p 0` |
| `mistral-small-3.2-24b` | `neuralgtr-mistral` / `neuralgtr-mistral-gpu` | `Mistral-Small-3.2-24B-Instruct-2506-Q4_K_M.gguf` (14.3 GB) | on / no | 65,536 / 65,536 / 2 | `--temp 0.15 --top-p 1.0 --min-p 0` |
| `gpt-oss-20b` | `neuralgtr-gptoss` / `neuralgtr-gptoss-gpu` | `gpt-oss-20b-MXFP4.gguf` (12.1 GB) | no / no | 131,072 / 131,072 / 4 | `--temp 1.0 --top-p 1.0 --top-k 0 --min-p 0` |

Every model is its maker's own open weights, unmodified, quantized by Unsloth or ggml-org (official builds only,
owner's decision 2026-12-06: no community builds with the refusals removed). Sources and licenses are in
[data.md](../models/data.md#base-model-for-the-fine-tune-track); all are Apache-2.0. Why these: [decisions.md](../project/decisions.md#2026-11-25-five-more-open-models-on-modal).
`SAMPLING` sets the server's default sampling for a model (a request's own values win); without it a
model gets Qwen's non-thinking settings (`--temp 0.7 --top-k 20 --top-p 0.8 --min-p 0`). The DRY repeat
penalty is off on every model (`DRY=0`, passed to `llama-server` explicitly, since current builds turn it
on when no flag is given); it made models misquote their own id and words from the system prompt. Each file is downloaded on a Modal CPU straight into the
volume, then deployed with its row's settings, for example:

```bash
uvx modal run deploy/modal/gtr_gpu.py::fetch --url https://huggingface.co/unsloth/gemma-4-26B-A4B-it-GGUF/resolve/main/gemma-4-26B-A4B-it-UD-Q4_K_M.gguf --name gemma-4-26B-A4B-it-UD-Q4_K_M.gguf
uvx modal run deploy/modal/gtr_gpu.py::fetch --url https://huggingface.co/unsloth/gemma-4-26B-A4B-it-GGUF/resolve/main/mmproj-BF16.gguf --name gemma-4-26B-A4B-it-official-mmproj-BF16.gguf
APP=neuralgtr-gemma LABEL=neuralgtr-gemma-gpu MODEL_ID=gemma-4-26b-a4b \
  MODEL_FILE=gemma-4-26B-A4B-it-UD-Q4_K_M.gguf MMPROJ_FILE=gemma-4-26B-A4B-it-official-mmproj-BF16.gguf \
  CTX=131072 KV_POOL=131072 PARALLEL=4 SAMPLING="--temp 1.0 --top-k 64 --top-p 0.95 --min-p 0" \
  uvx modal deploy deploy/modal/gtr_gpu.py
```

Qwen4 35B comes in two parts (both fetched into the volume; `MODEL_FILE` names the first), keeps its n-gram table
in the container's RAM (`CPU_TENSORS`) and gets the RAM for it (`MEMORY`):

```bash
APP=neuralgtr-exp LABEL=neuralgtr-exp-gpu MODEL_ID=qwen4-35b-a3b MODEL_FILE=Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf \
  CTX=131072 KV_POOL=131072 PARALLEL=4 CPU_TENSORS=per_layer_token_embd MEMORY=30720 \
  SAMPLING="--temp 0.7 --top-k 20 --top-p 0.8 --min-p 0 --presence-penalty 1.5" \
  uvx modal deploy deploy/modal/gtr_gpu.py
```

Add each URL to `NEURALGTR_API_URLS` with its id and context, `+vision` when vision is on and
`+video` when the app should offer video:
`https://<workspace>--neuralgtr-gemma-gpu.modal.run#gemma-4-26b-a4b@131072+vision+video`.
Then give it its ranks in `web/src/lib/models/model-strengths.ts` ([web.md](../product/web.md#best-for)).

Notes per model:

- **Qwen4-35B-A3B** replaced Qwen3.6-35B-A3B on 2026-12-06 in the same app (same URL), and is the default for
  chats and Code ([decisions.md](../project/decisions.md#2026-12-06-qwen4-35b-the-default-for-chats-and-code)). A
  mixture of experts (about 3-4B parameters used per token). Its file is bigger than the L4 because of a ~20B-parameter
  n-gram embedding table, but each token reads only a few rows of it, so `CPU_TENSORS=per_layer_token_embd` keeps it
  in the container's RAM and the ~19.5 GB left goes on the GPU, about what Qwen3.6 used. Its KV cache lives only in
  the 10 sparse-attention layers of 40, but its compute buffers are bigger: a 262K pool ran out of GPU memory by
  1.2 GB on a real L4 (2026-12-06), so it serves 131K. Vision is off to keep that room. It needs a llama.cpp build
  from 2026-12-03 or later: Modal keeps the image it pulled first, so deploy once with `MODAL_FORCE_BUILD=1` to
  pull the current `server-cuda` (an old one stops at `unknown pre-tokenizer type: 'qwen4'`). Reading the table from
  RAM costs speed: it writes at about 49-57 tok/s, under Qwen3.6's 111 but well over Qwen3.8 27B's 27. Sampling is
  Qwen's non-thinking set, plus the presence penalty its card recommends without thinking.
- **Qwen3.8-27B** is dense, so it is the slowest here (the whole model is read for every token), but
  it is the strongest at vision and computer use (OSWorld-Verified 84.3, AndroidWorld 81.9 on its
  model card): the pick for screenshots, the desktop app's computer access and a future browser
  extension.
- **Gemma 4 26B-A4B** and **gpt-oss-20b** are mixtures of experts and fast. **Mistral Small 3.2** is
  dense; its full-attention KV cache is the biggest per token, so it gets two chats at a time.

<a id="context-sizes"></a>**Why not every model's full trained context:** each context is the largest that
fits the L4 (23,034 MiB usable) beside the weights, the vision file and the compute buffers, measured on a real
L4 on 2026-11-26 with a 20K-token prompt. GTR, Qwen3.6 and gpt-oss got all they were trained for (Qwen4 is trained to 1M and gets 131K, its compute buffers being bigger). Qwen3.8 (21.1 GB
used at 131K) and Mistral (19.9 GB at 64K) are at the edge. Gemma fit 262K for text (22.1 GB) but ran out of
memory encoding a 2-minute video, so it serves 131K. Reasons in
[decisions.md](../project/decisions.md#2026-11-26-longer-contexts-video-and-effort-on-the-hosted-models).

<a id="video"></a>**Video:** a model with a vision file also takes video (`video_url` parts, decoded by the
image's ffmpeg). `VIDEO_FPS` (default 1) sets the frames read per second: llama-server's own 4 cost about 1,200
(Qwen3.8) to 1,900 (Gemma) tokens a second of 1080p, and Mistral about 4,200, so Mistral isn't offered video. At
1 a second a 2-minute 1080p clip is about 12K tokens on Qwen3.8 and 58K on Gemma. The web app caps a clip at
2 minutes and 16 MB ([web.md](../product/web.md#video)).

Measured on 2026-11-25 (one short reply on a warm L4, `llama-server` slots as listed above):

| Model | Writing speed | Vision check |
| --- | --- | --- |
| Qwen4-35B-A3B (2026-12-06) | 57 tok/s official build (49 for the earlier one; 45 with a 16K-token prompt, read at 2,400 tok/s) | off |
| Qwen3.6-35B-A3B (replaced 2026-12-06) | 111 tok/s | off |
| Qwen3.8-27B | 27 tok/s | read a screenshot's heading and buttons correctly |
| Gemma 4 26B-A4B | 89 tok/s | correct |
| Mistral Small 3.2 24B | 31 tok/s | correct |
| gpt-oss-20b | 100 tok/s | no vision |

A cold start (GPU wake plus loading the file) took 1.5 to 4 minutes; the web app shows "Starting the GPU…"
meanwhile. Since the official builds (2026-12-06) each model behaves as its maker ships it: all five quote their own
id from the system prompt, and they read the same test screenshot correctly; the official gpt-oss won't repeat other
text from the system prompt even when told it may (OpenAI's own behaviour). Asked who they are, the external models name their makers (Qwen, Google, Mistral, and ChatGPT for
gpt-oss): each is told its own name.

### Check after the first deploy

- **Client addresses:** per-IP guest limits read `X-Forwarded-For`
  (`web/src/lib/server/accounts/http.ts`). Sign in on `/admin` and check that the sessions list
  shows real addresses; if they are all empty, guests share one limit.
- Run the load test against the GPU URL ([Modal GPU](#modal-gpu)) and record the numbers.
- First numbers (2026-11-25, GTR v6 Q4_K_M on one L4, one chat): about 41 tok/s straight from the
  GPU and about 31 tok/s through the web app. After the GPU had scaled to zero, the first
  reply took about 10 s plus loading the model. A request without `NEURALGTR_API_KEY` gets 401.

## Modal GPU

Settings for `gtr_gpu.py` go in front of `uvx modal deploy`: `MODEL_ID`, `MODEL_FILE`,
`MMPROJ_FILE` (images and video), `VIDEO_FPS`, `CTX`, `KV_POOL`, `PARALLEL`, `SAMPLING`, `DRY`, `CACHE_RAM`, `MEMORY` and `MAX_GPUS` (see below). Without
`MODEL_ID` and `MODEL_FILE` the deploy serves the archived GTR fine-tune (`gtr-1-9b-ft-chat-Q4_K_M.gguf`, which must
be in the volume), so always set them. Pass them on every redeploy of another model, or the GPU starts without one. In
`NEURALGTR_API_URLS`, write `#<model id>` after the GPU's URL so the web app never wakes the GPU
just to list models.

<a id="context"></a>**Context per chat:** llama-server splits `-c` evenly between its parallel
slots unless the KV cache is unified. The GPU uses one shared pool (`--kv-unified`, `KV_POOL`
tokens) from which each chat may take up to `CTX` (`--kv-unified-per-slot`). The web app reads
that per-chat limit from `/v1/models` (`meta.n_ctx`) and sizes attachments and search results to
it. A server declared with `url#id` in `NEURALGTR_API_URLS` is never asked, so give the
declaration the context too (`url#id@262144`); without it the web app assumes 32K.

### Context windows

Chats and Code use different windows on our hosted models. **Code** gets the model's whole `CTX`: a task reads
many files and compacts near the end ([desktop.md](../product/code.md#compaction)). **Chats** fit their history into
`NEURALGTR_CHAT_CONTEXT` tokens (default 65,536; `0` = the whole window), reported to the page as
`chat_context` by `/api/models` (models on the user's own keys keep their full window). A chat rarely needs more:
past it, older turns are summarized as they are at any window ([web.md](../product/web.md#context)). The cap keeps each
chat's KV cache small, so `KV_POOL` holds more chats at once and a cache miss (a chat coming back after another
took its slot) re-reads at most 64K tokens instead of 256K, which is model time the allowance charges. Size the
pool so every slot can hold a capped chat: `KV_POOL` ≥ `PARALLEL` × `NEURALGTR_CHAT_CONTEXT` (4 × 65,536 =
262,144 fits the default chat model's pool).

**Prompt cache.** llama-server keeps each slot's prompt and reuses its matching start for the next message of
the same chat (on by default), and moves prompts it evicts to RAM, so a chat that comes back after others took
its slot finds its prefix there instead of reading it all again. Only cached tokens are free in the allowance.
The RAM cache is `CACHE_RAM` MiB (default 12,288, up from llama-server's 8,192; `0` turns it off), and the
container reserves `MEMORY` MiB for it (default `CACHE_RAM` + 2,048). Before, the container had Modal's default
128 MiB request, so the cache only grew while the machine had room to spare. **Cost:** memory is billed on the
larger of the reservation and what is used, about $0.008 per GiB-hour (Modal's pricing page, 2026-11-26), so
14 GiB is about $0.11 for each hour the GPU is awake, next to the L4's $0.74. There is no hard limit, which
could kill the server mid-reply; `--cache-ram` is its cap. The cache lives only while the GPU is awake: after
it scales to zero every chat starts cold. Not measured yet: run the load test (below) with chats that come back,
and lower `CACHE_RAM` if the hit rate doesn't pay for it.

### Usage allowance and the budget

The allowance ([accounts.md](../product/accounts.md#usage-allowance)) counts model time, which is GPU time
per reply slot, so it maps onto the credits. A GPU running `PARALLEL` slots spends one GPU-hour for up to
`PARALLEL` hours of model time when it is full, and one hour per hour when one chat is on it. With about $30 of
credits and an L4 at $0.74 an hour, there are about 40 GPU-hours a month (fewer with two hosted models, each its
own GPU, the idle tail after the last reply, and the prompt cache's memory, about 15% on top of each GPU-hour).

- **Site model time per month** (Admin → Settings): start at the GPU-hours the budget buys (e.g. 30 with the
  memory included), which is
  safe even if every reply ran alone; raise it once the Usage numbers show how many chats overlap.
- **Per account:** the defaults are strict (10 minutes per 5 hours, 20 a week), so one heavy user can use about
  1.5 hours of model time a month and the budget below lasts 10 to 20 regular users, more light ones.
- **Guests:** 2 minutes per 5 hours per network, and they stop at 80% of the site's month.
- **How many at once:** `PARALLEL` replies per GPU stream together; the next waits in the queue, and each account
  may have 2 at once. Measure with `scripts/serve/loadtest.py` (below) after each deploy.

**GPU type:** an L4, or an A10G (also 24 GB, roughly $0.99 an hour) when Modal has no L4 free;
without the fallback, chats wait until an L4 frees up. `GPUS=L4` in front of `modal deploy` turns
it off.

How it spends credits: an L4 costs roughly $0.74 per hour of running time (check Modal's
pricing page), so the free credits are a few dozen GPU-hours a month. The GPU only runs while
chats come in: the first message after a quiet spell waits about a minute for it to start (the web
app waits up to 5 minutes for the model to load instead of failing, `LOADING_WAIT_MS`), and
it stops 2 minutes after the last request (`SCALEDOWN` in `gtr_gpu.py`). `MAX_GPUS` (default 1)
caps how many GPUs Modal may start under load; each one bills separately. Once the credits are
used up Modal refuses requests until next month. The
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
limits in the web app ([accounts.md](../product/accounts.md)) keep one account from filling every slot.
Not yet measured on the L4: record the numbers here after the first deploy.

### The hosting budget

Everything the web app spends at Modal has one monthly amount, enforced by the app itself
(`web/src/lib/server/hosting-budget.ts`, the arithmetic in `web/src/lib/accounts/hosting-budget.ts`), so it stops
before Modal's $30 of monthly free credits are used and nothing is charged to the card on file:

- **What it counts.** The hosted models' GPUs by their billed awake time, not model time: a request to a sleeping GPU
  counts a minute for it to start, and every request keeps it awake for the 2-minute idle tail (`SCALEDOWN`);
  overlapping requests count once. Each GPU-hour is priced at `NEURALGTR_GPU_HOUR_USD` (default $1.30: an A10G's
  $0.99, the dearer of the two the GPUs run on, plus the container's memory). Cloud computers count their runs'
  charges ([cloud-coding.md](../product/cloud-coding.md#caps-and-cost)). Only servers at `*.modal.run` are counted.
- **When it's used up,** every hosted-model request (chats, helper calls, the desktop app's hosted models, scheduled
  chats, waking a GPU) is answered with the site's monthly-capacity message until the 1st (UTC), without reaching the
  GPU, and no cloud computer starts. Your own keys and local models keep working. If the meter can't be read, it
  refuses (money fails closed).
- **The amount:** `NEURALGTR_HOSTING_BUDGET_USD`, default $23 a month, under the $30 with room for storage beyond
  Modal's free storage, network egress and the estimate's error. `off` turns it off. The meter starts empty on its
  first day; spending before it existed isn't counted.
- **Still set Modal's own spend limit** (Modal → **Usage & Billing**, the workspace **spend limit**, at $0): the app's
  meter is an estimate, and Modal's limit is what stops out-of-pocket charges at the provider.

## Web app settings for hosting

The same environment variables as local use (`web/.env.example`), plus:

| Variable | What it does |
| --- | --- |
| `NEURALGTR_API_URLS` | servers in order of preference; a model served by several is tried in that order, the next one taking over on a network error, a 5xx, 429 or 402 reply (`web/src/lib/models/model-servers.ts`). `url#id[;id]` declares a server's models instead of asking it, `url#id@32768` its context too (the smallest of a model's servers is used), `+vision` that it reads images (`url#id@65536+vision`), `+video` that it watches videos (`url#id@131072+vision+video`) |
| `NEURALGTR_API_KEY` | bearer token sent to every model server |
| `NEURALGTR_CHAT_CONTEXT` | the window chats use on our hosted models (default 65536, `0` = whole window); Code keeps the whole window ([Context windows](#context-windows)) |
| `NEURALGTR_PROXY_HOPS` | proxies in front that append to `X-Forwarded-For` (default 1: Modal's or Heroku's router); Cloudflare isn't counted, it has its own setting below; 0 with none ([security.md](security.md#client-addresses)) |
| `NEURALGTR_BEHIND_CLOUDFLARE` | `1` when the site is proxied by Cloudflare: the visitor's address comes from `CF-Connecting-IP`, believed only on requests from Cloudflare's own addresses ([Cloudflare](#visitor-addresses)); unset otherwise, so nobody can pick an address by sending that header |
| `NEURALGTR_MIN_CLIENT` | oldest NeuralGTR Desktop and `ngtr` still answered, e.g. `desktop=0.3.0,ngtr=0.3.0`; unset refuses none ([api.md](../models/api.md#the-web-apps-routes)) |
| `NEURALGTR_CONTENT_POLICY` | `no-explicit` for this channel; unset locally |
| `NEURALGTR_ACCOUNTS` | `optional` (guests chat, accounts get usage and limits) or `required` (sign-in before chatting); [accounts.md](../product/accounts.md) |
| `NEURALGTR_DATABASE_URL` | the Postgres accounts database ([accounts.md](../product/accounts.md#database)); on Modal it comes from the secret |
| `NEURALGTR_DATA_KEY` | key for shared chats and synced account data on the server ([sharing.md](../product/sharing.md), [sync.md](../product/sync.md)); make one with `openssl rand -hex 32`. Losing it loses every shared chat and all synced data, so keep a copy somewhere safe |
| `NEURALGTR_MODEL_CATALOG_URL` | where the model catalog comes from (context windows, prices, vision for external models); models.dev's `api.json` by default, fetched once a day, `off` to turn it off ([providers.md](../product/providers.md#model-catalog)) |
| `NEURALGTR_CDN_URL` | an https mirror of jsDelivr for the libraries the browser loads when a reply needs them: Pyodide (Python), Mermaid (diagrams), and voice mode's libraries and speech detector (`web/src/lib/cdn.ts`). jsDelivr by default; set it where browsers can't reach jsDelivr. The mirror keeps jsDelivr's paths (`npm/<package>@<version>/...`, `pyodide/<version>/full/`). Read on every request, so no rebuild is needed. Kokoro's and Whisper's model files still come from Hugging Face ([#75](https://github.com/NeuralGTR/NeuralGTR/issues/75)) |
| `NEURALGTR_GEOCODER_URL` | city lookup for Settings → Location → Detect; OpenStreetMap's Nominatim by default (1 request a second, cached), `off` to turn it off |
| `NEURALGTR_ADMIN_EMAILS` | your email, so you are the admin; set it before the URL is public, otherwise the first sign-up becomes admin |
| `NEURALGTR_ADMIN_MFA` | `required` (default): the console needs a strong sign-in, a passkey or the two-step code |
| `NEURALGTR_ADMIN_URL`, `NEURALGTR_APP_URL` | the console's own address and the product's ([The admin host](#the-admin-host)) |
| `NEURALGTR_ANALYTICS` | `off` stops the [usage statistics](../product/analytics.md#running-it) everywhere; on by default |
| `NEURALGTR_SCHEDULED_CHATS` | `on` runs scheduled chats ([web.md](../product/web.md#scheduled-chats)); off by default. Limits: `NEURALGTR_SCHEDULES_PER_USER` (default 10), `NEURALGTR_SCHEDULE_RUNS_PER_DAY` (default 12) |
| `NEURALGTR_HOSTING_BUDGET_USD`, `NEURALGTR_GPU_HOUR_USD` | the monthly amount the app may spend at Modal (default 23, `off` for none) and what a GPU costs an hour awake (default 1.30) ([The hosting budget](#the-hosting-budget)) |
| `NEURALGTR_PHONE_RELAY` | `on` runs the relay for phones and browsers paired with NeuralGTR Desktop ([phone.md](../product/phone.md#running-a-relay)), which also offers remote Code at `/app/code` ([remote.md](../product/remote.md)); off by default. It sees only sealed frames, their sizes and times, and IPs |
| `NEURALGTR_GITHUB_WEBHOOK_SECRET` | the secret of the repository's webhook for releases, so a new one shows at once ([web.md](../product/web.md#changelog)); make one with `openssl rand -hex 32`. Unset: within minutes |
| `NEURALGTR_CRON_SECRET` | turns on `POST /api/schedules/tick` for a cron (below); make one with `openssl rand -hex 32` |
| `NEURALGTR_PASSKEY_RP_ID` | the passkey domain; only needed when the product and admin console run on separate hosts under one domain ([accounts.md](../product/accounts.md#passkeys)) |
| `NEURALGTR_GOOGLE_CLIENT_ID`, `NEURALGTR_GOOGLE_CLIENT_SECRET` | **Continue with Google** ([accounts.md](../product/accounts.md#google-sign-in)): the Web OAuth client's id and secret from Google Cloud → Google Auth Platform, with `<site>/api/auth/google/callback` as a redirect URI. Unset: no Google button, and its routes answer 404. Removing it later locks out accounts made with Google until an admin hands them a set-password link. The secret is never logged or sent to the browser |
| `NEURALGTR_TURNSTILE_SITE_KEY`, `NEURALGTR_TURNSTILE_SECRET_KEY` | the bot check on sign-up and **Forgot your password?** ([accounts.md](../product/accounts.md#bot-check)): a Turnstile widget's keys from Cloudflare → Turnstile, with the site's host names. Unset: no bot check. Free; the secret is never logged or sent to the browser |
| `NEURALGTR_RESEND_API_KEY`, `NEURALGTR_MAIL_FROM` (`NEURALGTR_MAIL_REPLY_TO`, `NEURALGTR_MAIL_DAILY_CAP`) | account email through Resend: links that confirm an address, **Forgot your password?** links and security alerts ([mail.md](../product/mail.md#setup)). The key needs only sending access to the verified domain; the sender is `NeuralGTR <noreply@neuralgtr.com>`. Unset: no email. At most 90 a day by default, under Resend's free plan |
| `NEURALGTR_GOOGLE_SITE_VERIFICATION`, `NEURALGTR_BING_SITE_VERIFICATION` | the ownership tokens from Google Search Console (HTML tag) and Bing Webmaster Tools (`msvalidate.01`), added to every page; read at build time ([web.md](../product/web.md#search-engines-and-ai-crawlers)) |

## Scheduled chats

Scheduled chats ([web.md](../product/web.md#scheduled-chats)) run on the web server and spend GPU time with nobody
watching, so they are off until `NEURALGTR_SCHEDULED_CHATS=on`.

- **Cost:** each run is one reply (plus a web search when the schedule searches): about a minute of the L4 when it
  is awake, plus its 2-minute idle tail and a cold start when it isn't, so roughly $0.03–0.05 a run at the GPU
  price above. Runs of external models cost us nothing (the user's own key). The cap is
  `NEURALGTR_SCHEDULE_RUNS_PER_DAY` runs per account a day (default 12) and `NEURALGTR_SCHEDULES_PER_USER`
  schedules (default 10); runs of our models also count toward each account's daily request limit.
- **On time on Modal:** the web container sleeps 15 minutes after the last visit, and its timer sleeps with it.
  `deploy/modal/neuralgtr_web.py` has a small cron function, `tick`, that runs a minute after every quarter hour
  (every schedule's time falls on one). It reads the database and, only when a schedule is due, calls
  `POST /api/schedules/tick` with `Authorization: Bearer <secret>`, which wakes the web app to run it. It needs
  `NEURALGTR_SCHEDULED_CHATS=on` and `NEURALGTR_CRON_SECRET` (any long random string) in the `neuralgtr-web`
  secret; without the secret the endpoint answers 404 and the cron does nothing, so schedules run when the site
  is next visited. **Cost:** the cron is 96 runs a day of a few seconds on 1/8 of a CPU, well under a cent a day;
  each due run then keeps the web container awake its 15-minute tail (about $0.015 at the price above). An hourly
  schedule therefore keeps it awake all day, about $1.44 a day.

## Google Cloud billing shut-off

The planned hosting split ([decisions](../project/decisions.md#2026-11-30-hosting-split-heroku-a-google-e2-micro-and-modal))
puts SearXNG on a free-tier Google Cloud **e2-micro**. Google Cloud budgets only send alerts, so
`deploy/gcp/billing-shutoff/` adds Google's documented workaround: the budget publishes its status to a Pub/Sub
topic several times a day, and a small Cloud Run function (`main.py`) unlinks the project's billing account once the
month's cost after credits (the free tier and trial credits count as credits) reaches `MAX_COST` (default `$0.01`).
Everything in the project then stops; linking the billing account again turns it back on.

**Set up** (Cloud Shell, from that folder):

```bash
./setup.sh PROJECT_ID BILLING_ACCOUNT_ID [MAX_COST_USD]
```

It creates the project if needed, links billing, enables the APIs, creates the `billing-alerts` topic and a
`billing-shutoff` service account that may only change the project's billing link (`roles/billing.projectManager`),
deploys the function (`us-east1`, one instance at most) and adds a `$1` budget named `<project> shut-off` that
publishes to the topic and emails at 50% and 100%. Running it again is safe. On a brand-new project it waits
and retries while Google settles the project's policies and the new roles (a few minutes).

**Check it** without spending anything: publish a fake alert with no cost and read the function's log.

```bash
gcloud pubsub topics publish billing-alerts --message='{"costAmount": 0, "budgetAmount": 1, "currencyCode": "USD"}'
gcloud functions logs read billing-shutoff --gen2 --region=us-east1 --limit=5   # "Cost is below 0.01; billing stays on"
```

**Limits:** budget data lags by hours, so a few cents can be billed before the function runs; during the free
trial nothing is charged at all. Keep a low limit on the card as the real cap. The function itself, the topic and
the budget stay inside the free tiers.

## Cloudflare

The hosting split serves `neuralgtr.com` through Cloudflare's free plan, proxied (the orange cloud), the way
most sites on a platform like Heroku do: Cloudflare answers visitors from its edge (TLS, HTTP/3, compression, cached
website pages, DDoS protection) and passes everything else on to Heroku. This section is the setup, in the order to
do it. The app's side is done: the visitor's address ([Visitor addresses](#visitor-addresses)) and the caching
headers ([Caching](#caching)).

### DNS and the certificate

Heroku advises against its automatic certificates (ACM) behind Cloudflare: Let's Encrypt's check and renewals need the
domain to point straight at Heroku. So the origin gets a **Cloudflare Origin CA certificate** instead, which only
Cloudflare trusts, lasts up to 15 years and never needs renewing.

1. On Heroku: `heroku domains:add neuralgtr.com` (and `www.neuralgtr.com`, `docs.neuralgtr.com`, `admin.neuralgtr.com`), and note the DNS target
   `heroku domains` shows (`<name>.herokudns.com`). `heroku certs:auto:disable` if ACM was on.
2. Make the key and request on your own computer, so the private key never leaves it:
   `openssl req -new -newkey rsa:2048 -nodes -keyout origin-key.pem -out origin.csr -subj "/CN=neuralgtr.com" -addext "subjectAltName=DNS:neuralgtr.com,DNS:*.neuralgtr.com"`.
   In Cloudflare, **SSL/TLS → Origin Server → Create certificate → Use my private key and CSR**, paste `origin.csr`
   and save the certificate as `origin.pem`. Upload both to the app: `heroku certs:add origin.pem origin-key.pem`
   (the same certificate serves [the SearXNG VM](#the-searxng-vm)). Keep the private key out of the repository.
3. **DNS → Records:** `CNAME neuralgtr.com → <name>.herokudns.com`, proxied (Cloudflare flattens a CNAME at the apex),
   and `CNAME www`, `CNAME docs` and `CNAME admin` to their own targets, proxied.
4. **SSL/TLS → Overview: Full (strict).** Cloudflare then checks the origin's certificate on every request. Never use
   Flexible: it reaches the origin over plain HTTP.

If you'd rather keep ACM, the order is: both records **DNS only** (grey cloud) until `heroku certs:auto` shows the
certificate issued, then proxied with Full (strict). Renewals happen behind the proxy, which Heroku doesn't support, so
watch `heroku certs:auto` a month before each expiry.

The app's own `<app>.herokuapp.com` address always stays reachable (Heroku can't turn it off). It answers like the
real site, and the address check below keeps it from being used to fake visitors' addresses.

### HTTPS and redirects

| Setting (Cloudflare dashboard) | Value | Why |
| --- | --- | --- |
| SSL/TLS → Edge Certificates → **Always Use HTTPS** | on | `http://` answered with a redirect at the edge |
| SSL/TLS → Edge Certificates → **HSTS** | on (since 2026-12-01): max-age 6 months, include subdomains, No-Sniff on, no preload at first | browsers stop trying `http://`; add preload later, it is hard to undo |
| SSL/TLS → Edge Certificates → **Minimum TLS version** | 1.2 | |
| SSL/TLS → Edge Certificates → **Automatic HTTPS Rewrites** | on | |
| Rules → Redirect Rules → template **Redirect from WWW to root** | `www.neuralgtr.com/*` → `https://neuralgtr.com/${1}`, 301, query string kept | one address for people and search engines |

None of this loops: the app itself never redirects between `http` and `https` and sends no HSTS header (it also runs
over plain HTTP on a LAN, [web.md](../product/web.md)), and with Full (strict) Cloudflare always reaches Heroku over
HTTPS, so Heroku's `X-Forwarded-Proto` is `https` and the app's `__Host-` cookies are set as on any HTTPS site.

### Caching

The app tells Cloudflare what it may keep (`headers()` in `web/next.config.ts`):

| Paths | `Cache-Control` | |
| --- | --- | --- |
| `/_next/static/*` | `public, max-age=31536000, immutable` (Next's own) | file names carry a hash |
| The website: `/`, `/how-it-works`, `/products`, `/products/*`, `/features`, `/compare`, `/privacy`, `/teams`, `/faq`, `/local-models`, `/download`, `/contact`, `/changelog/*` (feeds too), `/robots.txt`, `/sitemap.xml` | `public, max-age=0, s-maxage=600, stale-while-revalidate=86400` | the edge keeps a page 10 minutes and refreshes it in the background; browsers always ask, so a deploy shows within minutes |
| Images and icons outside `/_next/static` (`/brand/*`, `/site/*`, `/icons/*`, the icon and Open Graph images, the manifest) | `public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800` | not hashed, so not kept forever |
| `/app`, `/account`, `/admin`, `/login`, `/link`, `/pair`, `/share/*` | `private, no-store` | one browser's or account's pages are never stored |
| `/api/*` | whatever each route sets | a header in the config would replace theirs (streams need `no-cache, no-transform`) |

Cloudflare caches only files with static extensions by default, never HTML, so the website's pages need a rule:

- **Caching → Cache Rules → "Website pages":** when hostname is `neuralgtr.com` and the path is one of the website's
  paths above (`http.request.uri.path in {"/" "/how-it-works" "/products" "/features" "/compare" "/privacy" "/teams" "/faq" "/local-models" "/download" "/contact" "/robots.txt" "/sitemap.xml"} or starts_with(http.request.uri.path, "/products/") or starts_with(http.request.uri.path, "/changelog")`):
  **Eligible for cache**, Edge TTL **Use cache-control header if present**, Browser TTL **Respect origin**. Keep the
  query string in the cache key (the default): Next's `_rsc` parameter keeps page HTML and navigation data apart.
- **"Never cache the app":** when the path starts with `/app`, `/api`, `/admin`, `/account`, `/login`, `/link`,
  `/pair` or `/share`: **Bypass cache**. The headers already say so; the rule keeps it true if a header is ever wrong.
- **Caching → Configuration → Browser Cache TTL: Respect existing headers.**

The website's pages read no cookies and set none, so a cached copy is the same for everyone. No purge is needed after
a deploy; **Caching → Configuration → Purge Everything** shows a change at once.

### Speed

| Setting | Value |
| --- | --- |
| Speed → **HTTP/3 (with QUIC)** | on |
| Compression (Brotli) | on (Cloudflare's default) |
| Speed → **Early Hints** | on |
| Speed → **Rocket Loader** | **off**: it rewrites script tags and breaks Next's pages |
| Scrape Shield → **Email Address Obfuscation** | off: it rewrites the HTML and React then finds it changed |
| Network → **0-RTT** | off: early data can be replayed |
| Network → **WebSockets** | on (default) |

Streamed replies pass through as they come. Cloudflare closes a request that sends nothing for 100 seconds, and
Heroku's router one with no first byte in 30 seconds or silent for 55 seconds after that. A GPU waking from zero or a
model reading a long prompt can be quiet longer, so the chat route (and the desktop app's `/api/hosted`) answers
within 20 seconds even when the model hasn't, with an SSE comment (`: waiting`) at once, since a response with no
byte yet doesn't count for the router, and another after every 15 quiet seconds; readers skip comments
(`web/src/lib/server/keep-alive.ts`, `model-reply.ts`). A model error that comes after that point arrives as an error event in the
stream instead of an HTTP status.

### Bots and AI crawlers

The site wants to be read by search engines and AI assistants (it is how people find a free, open-source app), so:

| Setting | Value | Why |
| --- | --- | --- |
| Security → Bots → **Block AI bots** | off | AI crawlers may read the website and the docs |
| Security → Bots → **Bot Fight Mode** | off | on the free plan it can't be skipped for any path, so it would also challenge `ngtr`, the desktop app's and the extension's sign-in, feed readers and link previews |
| AI Crawl Control | Allow | same as above |
| Security → WAF → managed rules | Cloudflare's free managed ruleset, as it comes | |

The app's own limits (per network, per account, sign-in) stay the protection against abuse; Cloudflare doesn't replace
them.

### Visitor addresses

Behind Cloudflare, Heroku's router sees a Cloudflare edge, not the visitor. Cloudflare sends the visitor's address in
`CF-Connecting-IP` and overwrites any a visitor wrote, but the herokuapp.com address can be called directly with a made-up
one. With `NEURALGTR_BEHIND_CLOUDFLARE=1` the app believes the header only when the request came from one of
Cloudflare's published addresses (`CLOUDFLARE_RANGES` in `web/src/lib/server/accounts/address.ts`); a direct call is
keyed on the address Heroku saw, as before. Keep `NEURALGTR_PROXY_HOPS=1` (Heroku's router). Cloudflare announces
changes to its ranges ahead of time (`https://www.cloudflare.com/ips/`); update the list then.
[security.md](security.md#client-addresses) has the details.

### Analytics

The site counts its own visits ([analytics.md](../product/analytics.md)); Cloudflare's part is to say where a visit
comes from. Turn on **Rules → Settings → Managed Transforms → Add visitor location headers**: Cloudflare then sends
`CF-IPCountry`, `CF-Region` and `CF-IPCity` with each request, which the app believes only from Cloudflare's own
addresses, like the visitor's address ([Visitor addresses](#visitor-addresses), `cloudflareLocation` in
`web/src/lib/server/accounts/address.ts`). Without it the console shows countries only (from `CF-IPCountry`, sent while **Network → IP
Geolocation** is on, as it is by default) and no regions or cities.

A proxied site also gets Cloudflare's own traffic numbers (requests, bots, threats) under **Analytics & Logs**.
Cloudflare's **Web Analytics** script is not added: the site's own counting covers it, without a second company's
script on the page.

### Email

**Email → Email Routing** forwards addresses at the domain (e.g. `hello@`) to an inbox and adds its MX and SPF records
by itself. Add a DMARC record (`_dmarc` TXT `v=DMARC1; p=quarantine`) once mail is set up, so others can't send as the
domain. Account email goes out through Resend ([mail.md](../product/mail.md#setup)): add the SPF, DKIM and return-path
records Resend shows for the domain here, DNS only (not proxied).

### DNSSEC

**DNS → Settings → Enable DNSSEC**, then add the DS record it shows at the registrar where the domain was bought (a
domain registered with Cloudflare gets it by itself). It stops forged DNS answers for the domain. Turn it off at the
registrar first before ever moving DNS away from Cloudflare, or the domain stops resolving.

### The search host

`search.neuralgtr.com` is an A record to the VM, proxied, with the same Origin certificate and a Bypass cache rule
([The SearXNG VM](#the-searxng-vm)).

## Not done yet

- **Guests are capped by network, not by person:** in `optional` mode anyone with the URL can chat, held to the
  guest allowance (5 minutes of model time per 5 hours per network), the per-minute and concurrent-reply limits
  ([accounts.md](../product/accounts.md#usage-allowance)), and to 80% of the site's month once that cap is set.
  Many people behind one address share it, and someone with many networks gets many. Set
  **Site model time per month** before sharing the link widely, or switch to `NEURALGTR_ACCOUNTS=required`.
- Chats, projects and memory live in each visitor's browser, as locally; the server keeps
  accounts, sessions, usage counts and the chats people share (encrypted, [sharing.md](../product/sharing.md)).
