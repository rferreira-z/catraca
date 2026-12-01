#!/usr/bin/env bash
# Derruba tudo que `up` iniciou (containers e rede). Mantém o volume do banco,
# a menos que receba --volumes (ou -v): `npm run down -- --volumes`.
set -euo pipefail
cd "$(dirname "$0")/.."

export CATRACA_PROJECT="${CATRACA_PROJECT:-catraca}"
export CATRACA_PORT="${CATRACA_PORT:-3333}"

docker compose -p "$CATRACA_PROJECT" down --remove-orphans "$@"
