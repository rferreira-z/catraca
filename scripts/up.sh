#!/usr/bin/env bash
# Sobe Postgres + app, migra e roda a seed (no boot do app). Volta só quando o app está saudável.
set -euo pipefail
cd "$(dirname "$0")/.."

export CATRACA_PROJECT="${CATRACA_PROJECT:-catraca}"
export CATRACA_PORT="${CATRACA_PORT:-3333}"

if ! docker compose -p "$CATRACA_PROJECT" up -d --build --wait --wait-timeout 180; then
  echo "Falha ao subir o ambiente. Últimos logs do app:" >&2
  docker compose -p "$CATRACA_PROJECT" logs --tail 80 app >&2 || true
  exit 1
fi

echo
echo "Catraca no ar: http://localhost:${CATRACA_PORT}"
