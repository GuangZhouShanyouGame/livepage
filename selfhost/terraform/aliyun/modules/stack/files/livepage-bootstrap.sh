#!/bin/bash
# Create the first account of this LivePage instance (user + workspace + API token).
#
#   livepage-bootstrap "<nickname>" "<workspace name>"
#
# Run it as root ON THE INSTANCE (Cloud Assistant / Session Manager). The bootstrap endpoint only answers
# requests that come from the machine itself, with Host 127.0.0.1 and no forwarding headers; it is not
# reachable through the load balancer. The bootstrap token is read from the local env file and never printed.
#
# The response contains an API token (`token.plain`, sk-space-...). It is shown ONCE: store it now.
# Every call creates another user + workspace + token. When the first account exists, set
# `bootstrap_enabled = false` in Terraform and apply: the endpoint is then no longer mounted.
set -euo pipefail

ENV_FILE=/etc/livepage/space.env

if [ "$#" -ne 2 ]; then
  echo "usage: livepage-bootstrap <nickname> <workspace name>" >&2
  exit 2
fi

token="$(grep '^BOOTSTRAP_TOKEN=' "$ENV_FILE" | head -n 1 | cut -d= -f2-)"
if [ -z "$token" ]; then
  echo "BOOTSTRAP_TOKEN is empty: the bootstrap endpoint is switched off (bootstrap_enabled = false)." >&2
  exit 1
fi

body="$(python3 -c 'import json, sys; print(json.dumps({"nickname": sys.argv[1], "workspace": sys.argv[2]}))' "$1" "$2")"

# Header via stdin so the token does not show up in the process list.
printf 'x-bootstrap-token: %s\n' "$token" |
  curl -sS -X POST http://127.0.0.1:8092/internal/bootstrap \
    -H @- \
    -H 'content-type: application/json' \
    --data-binary "$body"
echo
