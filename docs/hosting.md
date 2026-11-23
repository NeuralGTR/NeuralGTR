# Hosting NeuralGTR for free

How to run the whole app (web UI, web search, document search, the model) on free cloud
tiers, without the Mac. Two providers, each doing what its free tier is good at:

| Piece | Where | Free tier |
| --- | --- | --- |
| Web app, SearXNG, embeddings, HTTPS, a CPU copy of the model | Oracle Cloud Always Free ARM VM | 4 OCPU, 24 GB RAM, 200 GB disk, no time limit |
| The model on a GPU (fast replies) | Modal, scales to zero | monthly free credits on the Starter plan (about $30 when this was written) |

The web app sends each chat to the Modal GPU first. While the GPU is waking, after the free
credits run out, or when Modal is down, it falls back to the CPU copy on the VM, which is slow
(a few words a second) but always there. Nothing is paid unless you add a card to Modal.

```
browser ── https ──> Caddy ──> web (Next.js) ──┬──> Modal L4 GPU  (llama-server, first choice)
                     (Oracle VM)               ├──> model: CPU llama-server (fallback)
                                               ├──> embed: Qwen3-Embedding (document search)
                                               └──> searxng (web search)
```

Files: [`deploy/oracle/`](../deploy/oracle) (Docker Compose, Caddyfile, `setup.sh`),
[`deploy/modal/gtr_gpu.py`](../deploy/modal/gtr_gpu.py), [`web/Dockerfile`](../web/Dockerfile).

## Content rules for this channel

Both providers' terms forbid hosting obscene material (checked 2026-11-10):

- **Modal** Terms of Service: customer content must not contain "indecent or obscene
  material", nothing illegal; use is for the customer's own service (we may not resell or give
  third parties direct access to Modal itself, which is why only our web app holds the key).
- **Oracle** Cloud Services Agreement / Acceptable Use Policy: no material that is "false,
  defamatory, harassing or obscene"; Oracle may remove content or suspend the account. Always
  Free resources that sit idle may be reclaimed.

So the hosted deployment sets `NEURALGTR_CONTENT_POLICY=no-explicit` (the default in
`deploy/oracle/.env.example`): the chat route adds one system instruction asking for
non-graphic replies on sexual topics, while sex education, health, relationships and romance
stay allowed (`web/src/lib/content-policy.ts`). This is a setting of this distribution channel
only, as AGENTS.md requires: local use leaves it unset and stays refusal-free, the model and its
data are unchanged, and the CSAM block is always on everywhere. The owner chose this on
2026-11-10 (docs/decisions.md).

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
`MODEL_FILE` to its name. 16K context (`CTX`) by default, since the CPU reads prompts at only
tens of tokens a second; search replies take noticeably longer than on the GPU. No images on
the CPU (no mmproj) and no Whisper server: the mic button uses the browser's own recognizer.

## 2. Modal GPU

From the repository root on any computer (the Modal CLI runs through `uvx`; nothing to install
into the project):

```bash
uvx modal setup                                                     # log in once
uvx modal secret create neuralgtr-api-key NEURALGTR_API_KEY=<NEURALGTR_API_KEY from deploy/oracle/.env>
uvx modal volume create neuralgtr-models
uvx modal volume put neuralgtr-models <path>/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf /
uvx modal deploy deploy/modal/gtr_gpu.py
```

`MODEL_ID`, `MODEL_FILE`, `MMPROJ_FILE` (images) and `CTX` (default 32768) can be set in front
of `modal deploy`; `MODEL_ID` must be the same as on the VM, or fallback has nothing to fall
back to. The deploy prints the URL, `https://<workspace>--neuralgtr-gpu.modal.run`. Put it
first in the VM's `.env`, with `#<model id>` after it so the web app never wakes the GPU just
to list models:

```bash
NEURALGTR_API_URLS=https://<workspace>--neuralgtr-gpu.modal.run#qwen3.5-9b-hauhau,http://model:8080
```

and run `sudo docker compose up -d`.

How it spends credits: an L4 costs roughly $0.80 per hour of running time (check Modal's
pricing page), so the free credits are a few dozen GPU-hours a month. The GPU only runs while
chats come in: the first message after a quiet spell waits about a minute for it to start, and
it stops 5 minutes after the last request (`SCALEDOWN` in `gtr_gpu.py`). `max_containers=1`
caps it at one GPU. Once the credits are used up Modal refuses requests and the web app answers
from the CPU copy until next month. The server only accepts requests carrying the key
(`llama-server --api-key`), which only the web app has.

## Web app settings for hosting

The same environment variables as local use (`web/.env.example`), plus:

| Variable | What it does |
| --- | --- |
| `NEURALGTR_API_URLS` | servers in order of preference; a model served by several is tried in that order, the next one taking over on a network error, a 5xx, 429 or 402 reply (`web/src/lib/model-servers.ts`). `url#id[;id]` declares a server's models instead of asking it |
| `NEURALGTR_API_KEY` | bearer token sent to every model server |
| `NEURALGTR_CONTENT_POLICY` | `no-explicit` for this channel; unset locally |
| `NEURALGTR_ACCOUNTS` | `optional` (guests chat, accounts get usage and limits) or `required` (sign-in before chatting); [accounts.md](accounts.md) |
| `NEURALGTR_ADMIN_EMAILS` | your email, so you are the admin; set it before the URL is public, otherwise the first sign-up becomes admin |

The accounts database is `/app/.data/neuralgtr.db` on the `web-data` Docker volume; back it up
with `docker compose cp web:/app/.data ./backup` (copy while the site is quiet).

## Not done yet

- **Guests have no daily limit:** in `optional` mode anyone with the URL can chat. Guests are
  held per IP to the per-minute and concurrent-reply limits ([accounts.md](accounts.md#usage-and-limits)),
  but daily limits only cover signed-in accounts. Switch to `NEURALGTR_ACCOUNTS=required` before sharing the link
  widely, since every visitor spends the GPU credits.
- Chats, projects and memory live in each visitor's browser, as locally; the server keeps only
  accounts, sessions and usage counts.
