#!/usr/bin/env bash
# The only deployment proving command. Requires Node 22 and a running Docker
# Engine with Compose v2+. First dependency/image builds need network access;
# all behavioral checks use loopback, temporary directories and a unique volume.
set -euo pipefail
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$script_dir/.."
if [[ "${1:-}" == --help ]]; then
  echo 'Usage: bash scripts/test-deploy.sh'
  echo 'Checks shell syntax, local start/preflight/live backup, Docker build, health, non-root user and restart persistence.'
  echo 'Requires Node 22, npm and running Docker with Compose. Cleans its temporary data, container, volume and image on exit.'
  exit 0
fi
if [[ $# -ne 0 ]]; then echo 'Usage: bash scripts/test-deploy.sh' >&2; exit 1; fi

temporary="$(mktemp -d "${TMPDIR:-/tmp}/party-deploy.XXXXXX")"
identifier="party-deploy-$(basename "$temporary" | tr '[:upper:]' '[:lower:]')-$$"
image="$identifier:test"
container="$identifier"
volume="$identifier-data"
cleanup() {
  result=$?
  trap - EXIT INT TERM
  if [[ $result -ne 0 ]]; then
    echo 'Deployment proof failed. Container logs (if created):' >&2
    docker logs "$container" 2>/dev/null || true
  fi
  # Names are unique to this invocation; never prune another party's resources.
  if docker container inspect "$container" >/dev/null 2>&1; then
    docker rm -f "$container" >/dev/null || result=1
  fi
  if docker volume inspect "$volume" >/dev/null 2>&1; then
    docker volume rm "$volume" >/dev/null || result=1
  fi
  if docker image inspect "$image" >/dev/null 2>&1; then
    docker image rm "$image" >/dev/null || result=1
  fi
  rm -rf -- "$temporary"
  if [[ $result -eq 0 ]]; then echo 'CLEANUP PASS: temporary container, volume, image and data removed.'; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Keep installer/native-build caches temporary too, including in restricted worktrees.
export npm_config_cache="$temporary/npm-cache"
export npm_config_devdir="$temporary/node-gyp"
export BUILDX_CONFIG="$temporary/buildx"

while IFS= read -r -d '' file; do bash -n "$file"; done < <(find scripts -type f -name '*.sh' -print0)
if command -v shellcheck >/dev/null 2>&1; then shellcheck scripts/*.sh; fi
for file in scripts/*.mjs; do node --check "$file"; done
bash scripts/start-party.sh --help >/dev/null
docker info >/dev/null
docker compose version
# This bootstrap is part of the proving command, so a fresh worktree is supported.
node --input-type=module -e "import {ensureDependencies} from './scripts/deploy-lib.mjs'; ensureDependencies();"
PARTY_TEST_TMP="$temporary" node --import tsx --test scripts/deploy.test.ts

# Use a temporary env file, never the host's .env or real data. Compose must refuse
# an unset PUBLIC_URL even if the caller normally exports one.
env_file="$temporary/compose.env"
printf 'PUBLIC_URL=\n' > "$env_file"
if PUBLIC_URL='' docker compose --env-file "$env_file" config --no-env-resolution >"$temporary/compose-error" 2>&1; then
  echo 'Compose incorrectly accepted a missing PUBLIC_URL.' >&2
  exit 1
fi
if ! grep -q 'Set PUBLIC_URL' "$temporary/compose-error"; then cat "$temporary/compose-error" >&2; exit 1; fi
PUBLIC_URL='http://192.168.1.2:3000' docker compose --env-file "$env_file" config --no-env-resolution >/dev/null

docker build --tag "$image" .
image_bytes="$(docker image inspect --format '{{.Size}}' "$image")"
node -e 'console.log("IMAGE SIZE: " + process.argv[1] + " bytes (" + (Number(process.argv[1])/1024/1024).toFixed(1) + " MiB)")' "$image_bytes"
docker volume create "$volume" >/dev/null
# Docker allocates a free ephemeral host port atomically, bound only to loopback.
HOST_PASSWORD="$(node -e 'console.log(require("node:crypto").randomBytes(24).toString("base64url"))')"
export HOST_PASSWORD
docker run --detach --name "$container" --publish 127.0.0.1::3000 \
  --mount "type=volume,source=$volume,target=/app/data" \
  --env HOST_PASSWORD --env PUBLIC_URL=http://192.168.1.2:3000 "$image" >/dev/null
wait_healthy() {
  for ((attempt=0; attempt<90; attempt++)); do
    state="$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' "$container")"
    if [[ "$state" == 'running healthy' ]]; then return 0; fi
    if [[ "$state" == *unhealthy* || "$state" == exited* || "$state" == dead* ]]; then
      echo "Container failed health check: $state" >&2
      return 1
    fi
    sleep 1
  done
  echo 'Container did not become healthy within 90 seconds.' >&2
  return 1
}
wait_healthy
published="$(docker port "$container" 3000/tcp)"
base="http://$published"
docker exec "$container" node --input-type=module -e '
  import assert from "node:assert/strict";
  import {readFileSync} from "node:fs";
  assert.notEqual(process.getuid(), 0);
  const uid = /^Uid:\s+(\d+)/m.exec(readFileSync("/proc/1/status", "utf8"))?.[1];
  assert(uid && uid !== "0", "PID 1 must not be root");
  console.log(`NON-ROOT PASS: process uid ${uid}`);
'
BASE_URL="$base" PROOF_FILE="$temporary/persistence.json" node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base = process.env.BASE_URL;
const health = await fetch(`${base}/api/health`);
assert.equal(health.status, 200);
const body = await health.json();
assert.equal(body.ok, true);
assert.equal(typeof body.version, 'string');
const client = await fetch(base);
assert.equal(client.status, 200);
assert.match(client.headers.get('content-type'), /text\/html/);
const html = await client.text();
assert.match(html, /id="root"/);
const asset = /src="([^" ]+\.js)"/.exec(html)?.[1];
assert(asset, 'Built client module is referenced');
assert.equal((await fetch(new URL(asset, base))).status, 200);
const login = await fetch(`${base}/api/host/login`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password: process.env.HOST_PASSWORD})});
assert.equal(login.status, 200);
const {hostToken} = await login.json();
const room = await fetch(`${base}/api/rooms`, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${hostToken}`}, body: '{}'});
assert.equal(room.status, 201);
const {roomCode} = await room.json();
writeFileSync(process.env.PROOF_FILE, JSON.stringify({hostToken, roomCode}), {mode: 0o600});
console.log('HTTP PASS: /api/health, client index, client asset and room creation');
NODE
# Exercise the production-only dependencies and backup tool inside the image too.
docker exec "$container" node scripts/backup-party.mjs /tmp/party-proof-backups
docker restart --time 10 "$container" >/dev/null
wait_healthy
# Docker Desktop may allocate a different ephemeral published port on restart.
published="$(docker port "$container" 3000/tcp)"
base="http://$published"
BASE_URL="$base" PROOF_FILE="$temporary/persistence.json" node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {hostToken, roomCode} = JSON.parse(readFileSync(process.env.PROOF_FILE, 'utf8'));
const response = await fetch(`${process.env.BASE_URL}/api/rooms`, {headers: {Authorization: `Bearer ${hostToken}`}});
assert.equal(response.status, 200, 'Saved host token survives restart');
const {rooms} = await response.json();
assert(rooms.some(room => room.roomCode === roomCode), 'SQLite room survives restart');
console.log('PERSISTENCE PASS: SQLite room and host session survived container restart');
NODE
echo 'DEPLOY PASS: shell syntax, local preflight/start/backup, image, health, client, non-root process and persistent data.'
