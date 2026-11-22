#!/usr/bin/env bash
# Pi-specific TLS pilot route using Nginx Proxy Manager's supported custom include.
set -euo pipefail
PILOT_TARGET=${1:-pi@192.168.1.10}
PILOT_DEPLOY_ROOT=$(cd "$(dirname "$0")" && pwd)
scp "$PILOT_DEPLOY_ROOT/nginx.conf" "$PILOT_TARGET:docker/openf1-pilot/nginx.conf"
ssh "$PILOT_TARGET" bash -s <<'REMOTE'
set -euo pipefail
root=$HOME/docker/openf1-pilot
curl -fsS --max-time 5 http://192.168.1.10:3050/healthz
# The config contains no secrets. The key remains inside NPM's existing mount.
docker exec nginx-proxy-manager mkdir -p /data/nginx/custom
docker cp "$root/nginx.conf" nginx-proxy-manager:/data/nginx/custom/openf1-pilot.conf
docker exec -i nginx-proxy-manager sh -s <<'NGINX'
set -eu
file=/data/nginx/custom/http.conf
line='include /data/nginx/custom/openf1-pilot.conf;'
if test -f "$file"; then cp "$file" "$file.pitwall-before"; else touch "$file"; cp "$file" "$file.pitwall-before"; fi
if ! grep -qF "$line" "$file"; then printf '\n%s\n' "$line" >>"$file"; fi
if ! nginx -t; then cp "$file.pitwall-before" "$file"; exit 1; fi
nginx -s reload
NGINX
curl -fsS --retry 5 --retry-all-errors --retry-delay 1 --max-time 10 --resolve openf1.gkcs.nl:443:192.168.1.10 https://openf1.gkcs.nl/healthz
REMOTE
