#!/usr/bin/env sh
set -eu
if ! command -v node >/dev/null 2>&1; then
  echo 'Install Node.js LTS (22 or 24) and Docker Desktop/Engine with Compose v2.' >&2
  exit 1
fi
task_root=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
exec node "$task_root/scripts/docker-up.mjs" --init "$@"
