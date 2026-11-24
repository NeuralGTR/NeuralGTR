"""The web app and web search on Modal, so nothing needs Oracle (docs/hosting.md).

One small CPU container runs the Next.js web app (public, on PORT) and SearXNG (127.0.0.1:8888,
never public). The chat model is the GPU app in deploy/modal/gtr_gpu.py. The image is built
from the COMMITTED code (`git archive HEAD`), so uncommitted work in the checkout never ships.

The accounts database is SQLite on the container's local disk. It is restored from the Volume
`neuralgtr-data` at start, copied back every BACKUP_EVERY seconds with SQLite's backup API, and
once more on shutdown. Volumes have no file locking, so SQLite never runs on the volume itself;
max_containers=1 keeps a single writer.

One-time setup (docs/hosting.md has the full steps; deploy gtr_gpu.py first for its URL):

    uvx modal volume create neuralgtr-data
    uvx modal secret create neuralgtr-web NEURALGTR_API_URLS='https://<gpu-url>#gtr-1-9b-ft-chat' \
        NEURALGTR_API_KEY=<same as neuralgtr-api-key> NEURALGTR_DATA_KEY=<random> \
        SEARXNG_SECRET=<random> NEURALGTR_ADMIN_EMAILS=<you>
    uvx modal deploy deploy/modal/neuralgtr_web.py
"""

import os
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import modal

PORT = 3000
BACKUP_EVERY = 60  # seconds
KEEP_DAYS = 14
DB = Path("/state/neuralgtr.db")
SAVED = Path("/data/neuralgtr.db")
ROOT = Path(__file__).resolve().parents[2]

ENV = {
    "NODE_ENV": "production",
    "NEXT_TELEMETRY_DISABLED": "1",
    "HOSTNAME": "0.0.0.0",
    "PORT": str(PORT),
    "NEURALGTR_DB": str(DB),
    "NEURALGTR_SURFACE": "all",  # no separate admin host on Modal (docs/security.md)
    "NEURALGTR_ADMIN_MFA": "required",
    "NEURALGTR_CONTENT_POLICY": "no-explicit",  # Modal terms (docs/hosting.md)
    "NEURALGTR_ACCOUNTS": "optional",
    "NEURALGTR_SEARXNG_URL": "http://127.0.0.1:8888",
}


def committed_source() -> str:
    """web/ and searxng/ as of HEAD, unpacked into a temp dir (only when deploying)."""
    out = tempfile.mkdtemp(prefix="neuralgtr-web-")
    tar = subprocess.run(["git", "-C", str(ROOT), "archive", "HEAD", "web", "searxng"], check=True, capture_output=True)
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
        "mkdir -p /etc/searxng && cp /src/searxng/settings.yml /etc/searxng/settings.yml",
    )

data = modal.Volume.from_name("neuralgtr-data", create_if_missing=True)
app = modal.App("neuralgtr-web")


def backup() -> None:
    """Copy the live database to the volume (consistent snapshot) and commit it."""
    if not DB.exists():
        return
    SAVED.parent.mkdir(parents=True, exist_ok=True)
    tmp = SAVED.with_suffix(".tmp")
    with sqlite3.connect(DB) as src, sqlite3.connect(tmp) as dst:
        src.backup(dst)
    os.replace(tmp, SAVED)
    daily = SAVED.parent / "backups" / f"neuralgtr-{time.strftime('%Y-%m-%d')}.db"
    daily.parent.mkdir(exist_ok=True)
    if not daily.exists():
        shutil.copy2(SAVED, daily)
    for old in daily.parent.glob("neuralgtr-*.db"):
        if old.stat().st_mtime < time.time() - KEEP_DAYS * 86400:
            old.unlink()
    data.commit()


def backup_loop() -> None:
    while True:
        time.sleep(BACKUP_EVERY)
        try:
            backup()
        except Exception as e:  # keep serving; the next round retries
            print(f"backup failed: {e}")


@app.cls(
    image=image,
    cpu=1.0,
    memory=2048,
    volumes={"/data": data},
    secrets=[modal.Secret.from_name("neuralgtr-web")],
    env=ENV,
    scaledown_window=15 * 60,
    max_containers=1,  # one SQLite writer
    timeout=24 * 60 * 60,
)
@modal.concurrent(max_inputs=100)
class Web:
    @modal.enter()
    def start(self) -> None:
        DB.parent.mkdir(parents=True, exist_ok=True)
        data.reload()
        if SAVED.exists() and not DB.exists():
            shutil.copy2(SAVED, DB)
        searx_env = {**os.environ, "SEARXNG_SETTINGS_PATH": "/etc/searxng/settings.yml"}
        subprocess.Popen(
            ["granian", "--interface", "wsgi", "--host", "127.0.0.1", "--port", "8888", "searx.webapp:app"],
            env=searx_env,
        )
        subprocess.Popen(["node", "server.js"], cwd="/app")
        threading.Thread(target=backup_loop, daemon=True).start()

    @modal.web_server(PORT, startup_timeout=120, label="neuralgtr")
    def web(self) -> None:
        pass

    @modal.exit()
    def stop(self) -> None:
        backup()
