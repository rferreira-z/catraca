#!/usr/bin/env bash
# Gates: typecheck + Vitest contra Postgres efêmero, tudo em container.
# Projeto compose próprio, derivado do caminho do checkout (worktrees paralelas não colidem).
# Sempre derruba com -v ao sair; o código de saída é o dos testes.
set -euo pipefail
cd "$(dirname "$0")/.."

if command -v sha256sum >/dev/null 2>&1; then
  hash="$(printf '%s' "$PWD" | sha256sum | cut -c1-8)"
else
  hash="$(printf '%s' "$PWD" | shasum -a 256 | cut -c1-8)"
fi
project="catraca-gates-${hash}"

compose() { docker compose -p "$project" -f docker-compose.gates.yml "$@"; }
cleanup() { compose down -v --remove-orphans >/dev/null 2>&1 || true; }

cleanup # restos de uma execução interrompida
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "gates: projeto compose ${project}"
set +e
compose run --build --rm tests
code=$?
set -e

if [ "$code" -eq 0 ]; then echo "gates: OK"; else echo "gates: FALHOU (código $code)" >&2; fi
exit "$code"
