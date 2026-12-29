"""The web app and web search on Modal (docs/operations/hosting.md).

One small CPU container runs the Next.js web app (public, on PORT) and SearXNG (127.0.0.1:8888,
never public). The chat model is the GPU app in deploy/modal/gtr_gpu.py. The image is built
from the COMMITTED code (`git archive HEAD`), so uncommitted work in the checkout never ships.

The accounts database is a hosted Postgres (NEURALGTR_DATABASE_URL in the secret, e.g. a free
Neon database; docs/operations/hosting.md#modal-only). The container keeps nothing on disk, so it can scale
to zero and come back with every account intact. max_containers=1 because rate limits and the
live updates of shared chats are kept in the web process's memory (docs/product/accounts.md#database).

`tick` is a small cron that runs scheduled chats on time while the web container sleeps: with
NEURALGTR_SCHEDULED_CHATS=on and NEURALGTR_CRON_SECRET in the secret, it wakes the web app only when a schedule is due.

One-time setup (docs/operations/hosting.md has the full steps; deploy gtr_gpu.py first for its URL):

    uvx modal secret create neuralgtr-web NEURALGTR_API_URLS='https://<gpu-url>#gtr-1-9b-ft-chat' \
        NEURALGTR_API_KEY=<same as neuralgtr-api-key> NEURALGTR_DATA_KEY=<random> \
        NEURALGTR_DATABASE_URL='postgres://...?sslmode=require' \
        SEARXNG_SECRET=<random> NEURALGTR_ADMIN_EMAILS=<you>
    uvx modal deploy deploy/modal/neuralgtr_web.py
"""

import os
import subprocess
import tempfile
from pathlib import Path

import modal

PORT = 3000
ROOT = Path(__file__).resolve().parents[2]

ENV = {
    "NODE_ENV": "production",
    "NEXT_TELEMETRY_DISABLED": "1",
    "HOSTNAME": "0.0.0.0",
    "PORT": str(PORT),
    "NEURALGTR_SURFACE": "all",  # no separate admin host on Modal (docs/operations/security.md)
    "NEURALGTR_ADMIN_MFA": "required",
    "NEURALGTR_CONTENT_POLICY": "no-explicit",  # Modal terms (docs/operations/hosting.md)
    "NEURALGTR_ACCOUNTS": "optional",
    "NEURALGTR_SEARXNG_URL": "http://127.0.0.1:8888",
}


def committed_source() -> str:
    """web/ and deploy/searxng/ as of HEAD, unpacked into a temp dir (only when deploying)."""
    out = tempfile.mkdtemp(prefix="neuralgtr-web-")
    tar = subprocess.run(
        ["git", "-C", str(ROOT), "archive", "HEAD", "web", "deploy/searxng"], check=True, capture_output=True
    )
    subprocess.run(["tar", "-x", "-C", out], input=tar.stdout, check=True)
    return out


image = (
    modal.Image.from_registry("node:26-bookworm-slim", add_python="3.12")
    .apt_install("git", "build-essential", "libxslt1-dev", "zlib1g-dev", "libffi-dev", "libssl-dev")
    # SearXNG's documented install: its requirements first, then the package without build
    # isolation (its setup.py imports searx, which needs them).
    .run_commands(
        "git clone --depth 1 https://github.com/searxng/searxng.git /opt/searxng",
        "pip install setuptools wheel granian -r /opt/searxng/requirements.txt",
        "pip install --no-build-isolation /opt/searxng",
    )
)
if modal.is_local():
    src = committed_source()
    image = image.add_local_dir(src, "/src", copy=True).run_commands(
        "cd /src/web && npm ci && NEXT_OUTPUT=standalone npm run build",
        "mkdir -p /app && cp -r /src/web/.next/standalone/. /app/",
        "cp -r /src/web/.next/static /app/.next/static && cp -r /src/web/public /app/public",
        "mkdir -p /etc/searxng && cp /src/deploy/searxng/settings.yml /etc/searxng/settings.yml",
    )

app = modal.App("neuralgtr-web")


@app.cls(
    image=image,
    cpu=1.0,
    memory=2048,
    secrets=[modal.Secret.from_name("neuralgtr-web")],
    env=ENV,
    scaledown_window=15 * 60,
    max_containers=1,  # rate limits and shared-chat live updates live in this process
    timeout=24 * 60 * 60,
)
@modal.concurrent(max_inputs=100)
class Web:
    @modal.enter()
    def start(self) -> None:
        if not os.environ.get("NEURALGTR_DATABASE_URL"):
            raise RuntimeError(
                "set NEURALGTR_DATABASE_URL in the neuralgtr-web secret (docs/operations/hosting.md#modal-only)"
            )
        searx_env = {**os.environ, "SEARXNG_SETTINGS_PATH": "/etc/searxng/settings.yml"}
        subprocess.Popen(
            ["granian", "--interface", "wsgi", "--host", "127.0.0.1", "--port", "8888", "searx.webapp:app"],
            env=searx_env,
        )
        subprocess.Popen(["node", "server.js"], cwd="/app")

    @modal.web_server(PORT, startup_timeout=120, label="neuralgtr")
    def web(self) -> None:
        pass


# Scheduled chats on time (docs/operations/hosting.md#scheduled-chats). Every schedule falls on a quarter hour in UTC
# (local minute 0, also in :30 and :45 zones; nextRun in web/src/lib/schedules/schedules.ts), so a tick a minute
# after each quarter is on time. The tick reads the database first and wakes the web container only when a
# schedule is due: waking it every quarter would keep it awake all day.
cron_image = modal.Image.debian_slim(python_version="3.12").pip_install("psycopg[binary]", "httpx")


@app.function(
    image=cron_image,
    schedule=modal.Cron("1,16,31,46 * * * *"),
    secrets=[modal.Secret.from_name("neuralgtr-web")],
    cpu=0.125,
    memory=256,
    timeout=180,
    max_containers=1,
)
def tick() -> None:
    import time

    import httpx
    import psycopg

    secret = os.environ.get("NEURALGTR_CRON_SECRET", "").strip()
    if os.environ.get("NEURALGTR_SCHEDULED_CHATS") != "on" or not secret:
        return
    now = int(time.time() * 1000)
    # Same rule as claimDue in web/src/lib/server/schedules/store.ts (columns from schema.ts); only reads.
    with psycopg.connect(os.environ["NEURALGTR_DATABASE_URL"], connect_timeout=20) as db:
        due = db.execute("SELECT 1 FROM schedules WHERE paused = 0 AND next_run_at <= %s LIMIT 1", (now,)).fetchone()
    if not due:
        return
    url = modal.Cls.from_name("neuralgtr-web", "Web")().web.get_web_url()
    # A cold web container takes up to its startup timeout to answer.
    res = httpx.post(f"{url}/api/schedules/tick", headers={"Authorization": f"Bearer {secret}"}, timeout=150)
    res.raise_for_status()
