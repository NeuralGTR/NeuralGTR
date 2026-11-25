#!/usr/bin/env bash
# One-time setup of NeuralGTR on an Oracle Cloud Always Free ARM VM (Ubuntu 24.04 or newer),
# run on the VM from a checkout of the repository:
#
#   deploy/oracle/setup.sh [DOMAIN]
#
# DOMAIN defaults to <public-ip>.sslip.io. Safe to run again: it keeps an existing .env and
# models, and only rebuilds and restarts the containers. docs/hosting.md has the whole walk-through.
set -euo pipefail
cd "$(dirname "$0")"

# Docker from Ubuntu's own packages.
if ! command -v docker >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y docker.io docker-compose-v2 curl
  sudo usermod -aG docker "$USER"
fi

# Oracle's Ubuntu images drop incoming traffic in iptables except SSH: open 80 and 443
# (the subnet's security list must allow them too, docs/hosting.md).
for port in 80 443; do
  sudo iptables -C INPUT -m state --state NEW -p tcp --dport "$port" -j ACCEPT 2>/dev/null ||
    sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport "$port" -j ACCEPT
done
command -v netfilter-persistent >/dev/null && sudo netfilter-persistent save

# .env: copied from the example once, blanks filled in.
if [[ ! -f .env ]]; then
  cp .env.example .env
  ip=$(curl -fsS https://ifconfig.me || true)
  sed -i "s|^DOMAIN=.*|DOMAIN=${1:-${ip:+$ip.sslip.io}}|" .env
  sed -i "s|^NEURALGTR_API_KEY=.*|NEURALGTR_API_KEY=$(openssl rand -hex 24)|" .env
  sed -i "s|^SEARXNG_SECRET=.*|SEARXNG_SECRET=$(openssl rand -hex 24)|" .env
  echo "wrote $(pwd)/.env"
fi
# Key for shared chats (docs/sharing.md); added to an older .env too. Never change it afterwards.
grep -q '^NEURALGTR_DATA_KEY=' .env || echo 'NEURALGTR_DATA_KEY=' >> .env
grep -q '^NEURALGTR_DATA_KEY=.' .env || sed -i "s|^NEURALGTR_DATA_KEY=.*|NEURALGTR_DATA_KEY=$(openssl rand -hex 32)|" .env
# Password of the Postgres accounts database (docs/accounts.md#database); added to an older .env too.
grep -q '^POSTGRES_PASSWORD=' .env || echo 'POSTGRES_PASSWORD=' >> .env
grep -q '^POSTGRES_PASSWORD=.' .env || sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
# The secrets in .env are for this user only (and root, which Docker runs as).
chmod 600 .env
set -a && source .env && set +a
[[ -n "$DOMAIN" ]] || { echo "set DOMAIN in $(pwd)/.env" >&2; exit 1; }

# Models: the chat model (MODEL_URL, or a file you copied into models/ yourself) and the embedder.
mkdir -p models
if [[ ! -f "models/$MODEL_FILE" ]]; then
  [[ -n "${MODEL_URL:-}" ]] || { echo "put models/$MODEL_FILE in place or set MODEL_URL" >&2; exit 1; }
  curl -fL --retry 5 -C - -o "models/$MODEL_FILE.part" "$MODEL_URL" && mv "models/$MODEL_FILE.part" "models/$MODEL_FILE"
fi
if [[ ! -f "models/$EMBED_FILE" ]]; then
  curl -fL --retry 5 -o "models/$EMBED_FILE" \
    "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/$EMBED_FILE"
fi

sudo docker compose up -d --build

# An older install kept accounts in SQLite in the web-data volume: copy them into Postgres once,
# then set the file aside (neuralgtr.db.moved). The copy refuses if Postgres already has accounts.
if sudo docker compose exec -T web test -f /app/.data/neuralgtr.db; then
  sudo docker compose exec -T web node --no-warnings scripts/sqlite-to-postgres.mts /app/.data/neuralgtr.db &&
    sudo docker compose exec -T web mv /app/.data/neuralgtr.db /app/.data/neuralgtr.db.moved
fi

# Health checks every 5 minutes and a backup every night (docs/hosting.md#monitoring).
command -v rclone >/dev/null || [[ -z "${BACKUP_REMOTE:-}" ]] || sudo apt-get install -y rclone
here=$(pwd)
( crontab -l 2>/dev/null | grep -v 'deploy/oracle/\(monitor\|backup\).sh'
  echo "*/5 * * * * $here/monitor.sh >/dev/null 2>&1 # deploy/oracle/monitor.sh"
  echo "30 3 * * * $here/backup.sh >>$here/backups/backup.log 2>&1 # deploy/oracle/backup.sh"
) | crontab -
mkdir -p backups
echo "NeuralGTR is starting at https://$DOMAIN (the model takes a minute to load: sudo docker compose logs -f model)"
echo "Admin console: https://admin.$DOMAIN (an admin account with two-step sign-in; docs/accounts.md#admin-console)"
