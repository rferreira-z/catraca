#!/usr/bin/env bash
# Consulta o banco do ambiente que está de pé: scripts/psql.sh "select email, role from users"
set -euo pipefail
cd "$(dirname "$0")/.."

if [ $# -lt 1 ]; then
  echo "uso: scripts/psql.sh \"SQL\"" >&2
  exit 2
fi

export CATRACA_PROJECT="${CATRACA_PROJECT:-catraca}"
export CATRACA_PORT="${CATRACA_PORT:-3333}"

docker compose -p "$CATRACA_PROJECT" exec -T db psql -U catraca -d catraca -At -v ON_ERROR_STOP=1 -c "$1"
