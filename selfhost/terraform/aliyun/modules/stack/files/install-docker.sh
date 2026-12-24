#!/bin/bash
# Install Docker Engine if it is not there yet, and pin the default bridge network. Run as root.
# Safe to run again.
#
#   DOCKER_BIP=192.168.200.1/24 bash install-docker.sh
#
# Supported out of the box: Alibaba Cloud Linux 3, using the steps from the Alibaba Cloud documentation
# ("Install and use Docker", https://help.aliyun.com/zh/ecs/use-cases/install-and-use-docker) and the
# in-VPC package mirror, so the install itself needs no internet access.
# Any other image: bake Docker into the image; this script then only configures and enables the service.
set -euo pipefail

# Docker's default bridge is 172.17.0.0/16. Alibaba Cloud default VPCs live in 172.16.0.0/12, so that range
# can swallow the route to the database, to Redis or back to the load balancer. DOCKER_BIP (gateway address
# with prefix length) moves the bridge to a range the VPC does not use. It has to be in daemon.json before
# Docker creates the bridge; other keys already in the file are kept.
bridge_changed=0
if [ -n "${DOCKER_BIP:-}" ]; then
  install -d -m 0755 /etc/docker
  result="$(
    python3 - "$DOCKER_BIP" <<'PY'
import json
import os
import sys

path = "/etc/docker/daemon.json"
conf = {}
if os.path.exists(path):
    with open(path) as f:
        text = f.read().strip()
    conf = json.loads(text) if text else {}
if conf.get("bip") == sys.argv[1]:
    print("same")
else:
    conf["bip"] = sys.argv[1]
    with open(path + ".tmp", "w") as f:
        json.dump(conf, f, indent=2)
        f.write("\n")
    os.replace(path + ".tmp", path)
    print("changed")
PY
  )"
  if [ "$result" = "changed" ]; then
    bridge_changed=1
  fi
fi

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

if ! command -v docker >/dev/null 2>&1; then
  os_id="$(sed -n 's/^ID=//p' /etc/os-release | tr -d '"')"
  case "$os_id" in
    alinux)
      # The network may not be up yet in the first seconds after boot.
      if ! retry 10 6 curl -fsSL -o /etc/yum.repos.d/docker-ce.repo http://mirrors.cloud.aliyuncs.com/docker-ce/linux/centos/docker-ce.repo; then
        echo "install-docker: cannot reach mirrors.cloud.aliyuncs.com" >&2
        exit 1
      fi
      sed -i 's|https://mirrors.aliyun.com|http://mirrors.cloud.aliyuncs.com|g' /etc/yum.repos.d/docker-ce.repo
      retry 3 10 dnf -y install dnf-plugin-releasever-adapter --repo alinux3-plus
      retry 3 10 dnf -y install docker-ce docker-ce-cli containerd.io
      ;;
    *)
      echo "install-docker: unsupported OS '$os_id'. Use Alibaba Cloud Linux 3 or an image with Docker preinstalled." >&2
      exit 1
      ;;
  esac
fi

if [ "$bridge_changed" = 1 ] && systemctl is-active --quiet docker; then
  # Docker was already running with another bridge range: restart it so docker0 moves.
  systemctl restart docker
fi
systemctl enable --now docker
