#!/usr/bin/env bash
set -euo pipefail
ROOT=/home/pi/docker/openf1-collector
cd "$ROOT"
docker compose -f compose.yml up -d mongo api
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 3 http://172.17.0.1:8001/ >/dev/null; then break; fi
  if [ "$attempt" = 30 ]; then echo 'Local OpenF1 API did not become healthy.' >&2; exit 1; fi
  sleep 2
done
python3 "$ROOT/seed_race_session.py"
docker compose -f compose.yml run --rm --no-deps collector
