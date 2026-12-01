#!/usr/bin/env bash
# Rajada de n compras simultâneas (padrão 30) pela API de parceiros — o mesmo comando do passo 15 do fluxo
# do avaliador. Saída: contagem por status HTTP (ex.: "5 202" e "25 409" num evento de lotação 5).
#
#   scripts/burst.sh <eventId> [n]
#
# Variáveis: API (padrão http://localhost:${CATRACA_PORT:-3333}) e KEY (padrão catraca-parceiro-dev-123).
# A rota POST /api/partner/events/:id/purchases chega com F05.
set -euo pipefail

if [ $# -lt 1 ] || [ -z "$1" ]; then
  echo "uso: scripts/burst.sh <eventId> [n=30]" >&2
  exit 2
fi

E="$1"
N="${2:-30}"
API="${API:-http://localhost:${CATRACA_PORT:-3333}}"
KEY="${KEY:-catraca-parceiro-dev-123}"

seq "$N" | xargs -P "$N" -I{} curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST "$API/api/partner/events/$E/purchases" \
  -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
  -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
