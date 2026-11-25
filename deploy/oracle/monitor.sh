#!/usr/bin/env bash
# Health check for the Oracle VM (docs/hosting.md#monitoring), run by cron every 5 minutes
# (setup.sh installs it; run it by hand any time):
#
#   deploy/oracle/monitor.sh            # checks, restarts what is unhealthy, alerts on changes
#   deploy/oracle/monitor.sh --status   # prints the checks, no restarts or alerts
#
# Checks: every container is running and healthy (an unhealthy one is restarted), the site
# answers over HTTPS, the disk and memory have room, and last night's backup ran. A problem
# is sent once to ALERT_URL when it starts and once when it clears (state in .monitor-state),
# so a long outage is one message, not one every 5 minutes. When all is well it pings
# HEARTBEAT_URL, a dead man's switch (e.g. healthchecks.io) that alerts you when the pings
# stop: that catches the case no script on the VM can report, the VM itself being down.
set -uo pipefail
cd "$(dirname "$0")" || exit 1
set -a && source .env && set +a

STATUS_ONLY=false
[[ "${1:-}" == --status ]] && STATUS_ONLY=true
DISK_MAX=${MONITOR_DISK_MAX:-85}  # percent used on / before alerting
MEM_MIN_MB=${MONITOR_MEM_MIN_MB:-1024}  # available memory before alerting
problems=()

compose() { sudo docker compose "$@"; }

# Containers: running, and healthy where a healthcheck is defined.
for svc in caddy web admin db model embed searxng; do
  id=$(compose ps -q "$svc" 2>/dev/null)
  if [[ -z "$id" ]]; then
    problems+=("$svc: not running")
    $STATUS_ONLY || compose up -d "$svc" >/dev/null 2>&1
    continue
  fi
  state=$(sudo docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id")
  case "$state" in
    "running healthy" | "running " | "running starting") ;;
    *)
      problems+=("$svc: $state")
      $STATUS_ONLY || compose restart "$svc" >/dev/null 2>&1
      ;;
  esac
done

# The site from the outside path (Caddy + certificate + web app).
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$DOMAIN/" || echo 000)
[[ "$code" == 200 ]] || problems+=("https://$DOMAIN/ answered $code")
# The admin console's sign-in page (404 means ADMIN_ALLOW_IPS keeps this VM out, which is fine).
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://admin.$DOMAIN/login" || echo 000)
[[ "$code" == 200 || "$code" == 404 ]] || problems+=("https://admin.$DOMAIN/login answered $code")

# Room to work: Docker images, logs and backups all land on the boot volume.
disk=$(df --output=pcent / | tail -1 | tr -dc '0-9')
((disk < DISK_MAX)) || problems+=("disk ${disk}% full")
mem=$(free -m | awk '/^Mem:/ {print $7}')
((mem > MEM_MIN_MB)) || problems+=("only ${mem} MB memory available")

# Backups: the newest one should be under 26 hours old (backup.sh runs nightly).
newest=$(ls -t backups/neuralgtr-*.tar.gz* 2>/dev/null | head -1)
if [[ -z "$newest" ]]; then
  problems+=("no backup yet in $(pwd)/backups")
elif (($(date +%s) - $(stat -c %Y "$newest") > 26 * 3600)); then
  problems+=("last backup is older than a day: $newest")
fi

report=$(printf '%s\n' "${problems[@]}")
if $STATUS_ONLY; then
  echo "disk ${disk}% | memory available ${mem} MB | newest backup ${newest:-none}"
  [[ ${#problems[@]} -eq 0 ]] && echo "all ok" || echo "$report"
  exit 0
fi

notify() {
  [[ -n "${ALERT_URL:-}" ]] && curl -fsS --max-time 15 -H "Title: NeuralGTR $DOMAIN" -d "$1" "$ALERT_URL" >/dev/null
  logger -t neuralgtr-monitor "$1"
}

previous=$(cat .monitor-state 2>/dev/null || true)
if [[ ${#problems[@]} -gt 0 ]]; then
  [[ "$report" != "$previous" ]] && notify "Problem on $DOMAIN (unhealthy services were restarted):"$'\n'"$report"
  printf '%s' "$report" >.monitor-state
else
  [[ -n "$previous" ]] && notify "All clear on $DOMAIN again."
  rm -f .monitor-state
  [[ -n "${HEARTBEAT_URL:-}" ]] && curl -fsS --max-time 15 "$HEARTBEAT_URL" >/dev/null
fi
exit 0
