#!/usr/bin/env bash
# Roda a seed de novo (idempotente) no ambiente que está de pé.
set -euo pipefail
cd "$(dirname "$0")/.."

export CATRACA_PROJECT="${CATRACA_PROJECT:-catraca}"
export CATRACA_PORT="${CATRACA_PORT:-3333}"

docker compose -p "$CATRACA_PROJECT" exec -T app node dist/seed.js
