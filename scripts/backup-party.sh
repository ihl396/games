#!/usr/bin/env bash
set -euo pipefail
if ! command -v node >/dev/null 2>&1 || [[ "$(node -p 'process.versions.node.split(".")[0]')" != 22 ]]; then
  echo 'Node 22 is required. Install Node 22 (or run nvm use), then retry scripts/backup-party.sh.' >&2
  exit 1
fi
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec node "$script_dir/backup-party.mjs" "$@"
