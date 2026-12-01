#!/bin/bash
# Startup script of the SearXNG e2-micro on Google Cloud (docs/operations/hosting.md#the-searxng-vm). Runs as root on
# every boot: installs Docker once, pulls the latest SearXNG and Caddy, and serves SearXNG on 443 behind Cloudflare.
# Only https://<host>/<search-path>/... reaches SearXNG; everything else is 404. Its settings, the secret path and the
# Cloudflare Origin certificate come from the instance's metadata (searxng-settings, search-path, tls-cert, tls-key),
# never from this file.
set -euo pipefail

md() { curl -sf -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1"; }
dir=/opt/searxng
mkdir -p "$dir"
cd "$dir"

# 1 GB of memory is tight for two containers: a swap file keeps a busy moment from killing one.
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi
swapon -a || true

command -v docker >/dev/null || { apt-get update && apt-get install -y docker.io; }
systemctl enable --now docker

[ -s secret ] || (umask 077 && openssl rand -hex 32 >secret)
md searxng-settings >settings.yml
search_path=$(md search-path | tr -d '[:space:]')
(umask 077 && md tls-cert >cert.pem && md tls-key >key.pem)
cat >Caddyfile <<'EOF'
{
	auto_https off
	admin off
}
:443 {
	tls /etc/caddy/cert.pem /etc/caddy/key.pem
	handle_path /{$SEARCH_PATH}/* {
		reverse_proxy searxng:8080
	}
	respond 404
}
EOF

docker pull -q docker.io/searxng/searxng:latest
docker pull -q docker.io/library/caddy:2
docker network inspect search >/dev/null 2>&1 || docker network create search
docker rm -f searxng caddy >/dev/null 2>&1 || true
docker run -d --name searxng --network search --restart unless-stopped \
  -e SEARXNG_SECRET="$(cat secret)" -v "$dir/settings.yml:/etc/searxng/settings.yml:ro" \
  docker.io/searxng/searxng:latest
docker run -d --name caddy --network search --restart unless-stopped -p 443:443 -e SEARCH_PATH="$search_path" \
  -v "$dir/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$dir/cert.pem:/etc/caddy/cert.pem:ro" \
  -v "$dir/key.pem:/etc/caddy/key.pem:ro" docker.io/library/caddy:2
docker image prune -f >/dev/null
