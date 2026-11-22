#!/usr/bin/env bash
# Run from any directory: pilot/deploy.sh [pi@192.168.1.10].
# session-timing, phone-app, pilot-host: verify, stage, smoke, switch, rollback.
set -euo pipefail
PILOT_TARGET=${1:-pi@192.168.1.10}
PILOT_ROOT=$(cd "$(dirname "$0")" && pwd)
cd "$PILOT_ROOT"
npm run lint
npm test
npm run test:browser
python3 -m unittest discover -s tests -p 'test_*.py'
PILOT_RELEASE=$(python3 - <<'PY'
import hashlib
from pathlib import Path
root = Path('.')
files = [Path('server.py'), Path('Dockerfile'), Path('compose.yml'), *sorted(Path('web').glob('*'))]
hash = hashlib.sha256()
for file in files:
    hash.update(str(file).encode() + b'\0' + file.read_bytes())
print(hash.hexdigest()[:16])
PY
)
# The base image is resolved during build; the built image is promoted unchanged.
ssh "$PILOT_TARGET" "mkdir -p docker/openf1-pilot/releases/$PILOT_RELEASE"
rsync -az --delete --include='server.py' --include='Dockerfile' --include='.dockerignore' --include='compose.yml' --include='web/***' --exclude='*' ./ "$PILOT_TARGET:docker/openf1-pilot/releases/$PILOT_RELEASE/"
ssh "$PILOT_TARGET" bash -s -- "$PILOT_RELEASE" <<'REMOTE'
set -euo pipefail
release=$1
root=$HOME/docker/openf1-pilot
cd "$root"
# A lock covers build, verification and promotion, including concurrent chats.
exec 9>deploy.lock
flock -n 9 || { echo 'A pilot deployment is already running.' >&2; exit 1; }
previous=$(cat current-release 2>/dev/null || true)
image=openf1-pilot:$release
if ! docker image inspect "$image" >/dev/null 2>&1; then
  docker build --label "org.opencontainers.image.revision=$release" -t "$image" "releases/$release"
fi
candidate=openf1-pilot-check-$release
cleanup() { docker rm -f "$candidate" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker run -d --name "$candidate" --read-only --cap-drop ALL --security-opt no-new-privileges --memory 192m "$image" >/dev/null
# Bounded startup smoke on the candidate artifact, before binding the pilot port.
for attempt in $(seq 1 15); do
  if docker exec "$candidate" python -c "import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:8080/healthz',timeout=2); assert r.status==200" >/dev/null 2>&1; then break; fi
  if [ "$attempt" = 15 ]; then docker logs "$candidate"; exit 1; fi
  sleep 1
done
cleanup
if ! test -f .env; then touch .env; chmod 600 .env; fi
export PILOT_RELEASE=$release
if ! docker compose --env-file .env -f "releases/$release/compose.yml" up -d --no-build; then
  if test -n "$previous"; then PILOT_RELEASE=$previous docker compose --env-file .env -f "releases/$previous/compose.yml" up -d --no-build; fi
  exit 1
fi
healthy=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 3 http://192.168.1.10:3050/healthz >/dev/null; then healthy=1; break; fi
  sleep 1
done
if test "$healthy" != 1; then
  if test -n "$previous"; then PILOT_RELEASE=$previous docker compose --env-file .env -f "releases/$previous/compose.yml" up -d --no-build; fi
  echo 'Pilot health check failed; previous release restored when available.' >&2
  exit 1
fi
printf '%s\n' "$release" >current-release
printf '%s\n' "$previous" >previous-release
mkdir -p receipts
docker image inspect "$image" --format '{{.Id}}' >"receipts/$release.image"
printf 'Pilot healthy: http://192.168.1.10:3050 (release %s)\n' "$release"
REMOTE
