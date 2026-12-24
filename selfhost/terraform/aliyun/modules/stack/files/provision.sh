#!/bin/bash
# Provision this instance: Docker, registry login, image pull, the systemd unit, then wait until the app
# answers its health check. Run as root. cloud-init runs it once at first boot (through the user-data
# stub); it is safe to run again by hand after fixing whatever went wrong:
#
#   sudo bash /opt/livepage/provision.sh
#
# Result, one line:  /var/lib/livepage/provision.status
#   running <time> <step>      still working
#   ok <time> ...              the container is up and /healthz answers
#   failed <time> step=<step>  see the log; nothing serves traffic until this is fixed
# Log: /var/log/livepage-init.log (the failure line also goes to the system log and the serial console,
# which the ECS console shows under "system log").
#
# The image is pulled HERE and only here. The systemd unit starts the container with `--pull never`, so a
# crash or a reboot restarts exactly the image that was deployed and never picks up a re-pushed tag.
set -euo pipefail
umask 077

STATUS_FILE=/var/lib/livepage/provision.status
LOG_FILE=/var/log/livepage-init.log
CONF_FILE=/etc/livepage/provision.env
REGISTRY_FILE=/etc/livepage/registry
HEALTH_URL=http://127.0.0.1:8092/healthz
# First start runs every database migration before the app listens.
HEALTH_WAIT_SECONDS="${HEALTH_WAIT_SECONDS:-900}"

install -d -m 0755 /var/lib/livepage
exec >>"$LOG_FILE" 2>&1

step="start"

set_status() {
  printf '%s %s %s\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$2" >"$STATUS_FILE.tmp"
  chmod 644 "$STATUS_FILE.tmp"
  mv -f "$STATUS_FILE.tmp" "$STATUS_FILE"
}

say() {
  echo "livepage-init: $*"
}

begin() {
  step="$1"
  set_status running "$step"
  say "step: $step"
}

on_exit() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    local message="FAILED at step '$step' (exit $code). Log: $LOG_FILE. After fixing: sudo bash /opt/livepage/provision.sh"
    set_status failed "step=$step exit=$code"
    say "$message"
    logger -t livepage-init -- "$message" 2>/dev/null || true
    echo "livepage-init: $message" >/dev/console 2>/dev/null || true
  fi
}
trap on_exit EXIT

# retry <attempts> <pause seconds> <command...>
retry() {
  local attempts="$1" pause="$2" n=1
  shift 2
  until "$@"; do
    if [ "$n" -ge "$attempts" ]; then
      return 1
    fi
    n=$((n + 1))
    sleep "$pause"
  done
}

# Read one KEY=value line of the config file (the same file is the unit's EnvironmentFile; it is never
# sourced, so a value cannot run as shell).
conf() {
  grep "^$1=" "$CONF_FILE" | head -n 1 | cut -d= -f2-
}

registry_login() {
  local server user
  server="$(sed -n 1p "$REGISTRY_FILE" | base64 -d)"
  user="$(sed -n 2p "$REGISTRY_FILE" | base64 -d)"
  sed -n 3p "$REGISTRY_FILE" | base64 -d | docker login --username "$user" --password-stdin "$server"
}

say "start $(date -u +%Y-%m-%dT%H:%M:%SZ)"

begin config
image="$(conf LIVEPAGE_IMAGE)"
bip="$(conf DOCKER_BIP)"
if [ -z "$image" ]; then
  say "LIVEPAGE_IMAGE is missing in $CONF_FILE"
  exit 1
fi

begin docker
DOCKER_BIP="$bip" bash /opt/livepage/install-docker.sh

if [ -s "$REGISTRY_FILE" ]; then
  begin registry-login
  retry 5 15 registry_login
fi

begin image-pull
retry 5 15 docker pull "$image"

begin service
systemctl daemon-reload
systemctl enable livepage.service
# restart, not start: a rerun must pick up a changed environment or image.
systemctl restart --no-block livepage.service

begin health
deadline=$(($(date +%s) + HEALTH_WAIT_SECONDS))
until curl -fsS -o /dev/null --max-time 5 "$HEALTH_URL"; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    say "the app did not answer $HEALTH_URL within $HEALTH_WAIT_SECONDS s; see: journalctl -u livepage"
    exit 1
  fi
  sleep 5
done

set_status ok "image=$image"
say "done $(date -u +%Y-%m-%dT%H:%M:%SZ)"
