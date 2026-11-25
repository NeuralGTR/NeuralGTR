#!/usr/bin/env bash
# Nightly backup of what cannot be downloaded again (docs/hosting.md#backups), run by cron at
# 03:30 (setup.sh installs it; run it by hand any time):
#
#   deploy/oracle/backup.sh                 # back up now
#   deploy/oracle/backup.sh --restore FILE  # put a backup back (stops the web app meanwhile)
#
# What: the accounts database (accounts, settings, usage, shared chats, synced data), dumped while
# the app runs with pg_dump, which gives a consistent snapshot, and .env (the keys and secrets). Not the models or images: setup.sh downloads and builds those again.
# Where: backups/neuralgtr-<time>.tar.gz here, the last BACKUP_KEEP_DAYS days (default 14).
# BACKUP_PASSPHRASE encrypts each file (AES-256, openssl); BACKUP_REMOTE copies it off the VM
# with rclone (e.g. Oracle Object Storage, free up to 20 GB: `rclone config` once, then
# BACKUP_REMOTE=oos:neuralgtr-backups). A backup that only lives on the VM is lost with it.
set -euo pipefail
cd "$(dirname "$0")"
set -a && source .env && set +a
mkdir -p backups
chmod 700 backups

decrypt() { if [[ "$1" == *.enc ]]; then openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$1"; else cat "$1"; fi; }

if [[ "${1:-}" == --restore ]]; then
  file=${2:?usage: backup.sh --restore backups/neuralgtr-<time>.tar.gz[.enc]}
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  decrypt "$file" | tar -xz -C "$work"
  sudo docker compose stop web admin
  sudo docker compose exec -T db pg_restore -U neuralgtr -d neuralgtr --clean --if-exists --no-owner \
    <"$work/neuralgtr.dump"
  sudo docker compose up -d web admin
  echo "restored the database from $file; the .env from it is in the archive if you need it (not overwritten)"
  exit 0
fi

stamp=$(date -u +%Y%m%d-%H%M%S)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# A consistent dump of the live database (custom format, for pg_restore).
sudo docker compose exec -T db pg_dump -U neuralgtr -d neuralgtr -Fc >"$work/neuralgtr.dump"
cp .env "$work/env"
out="backups/neuralgtr-$stamp.tar.gz"
tar -czf "$out" -C "$work" .
if [[ -n "${BACKUP_PASSPHRASE:-}" ]]; then
  openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -in "$out" -out "$out.enc"
  rm "$out"
  out="$out.enc"
fi
chmod 600 "$out"
echo "wrote $out ($(du -h "$out" | cut -f1))"

if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  rclone copy "$out" "$BACKUP_REMOTE" && echo "copied to $BACKUP_REMOTE"
fi
find backups -name 'neuralgtr-*.tar.gz*' -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
