# F05 — Plano

1. `partner/routes.ts` com hook de chave (`onRequest`) e error handler (422 para corpo inválido).
2. `GET /events` com availableSeats via `getSeatSummary`.
3. `POST /events/:eventId/purchases` mapeando erros do `purchaseTicket` na ordem do contrato.
4. `GET /tickets/:ticketId`.
5. Registrar o plugin em `app.ts` (prefixo `/api/partner`).
6. Testes de integração (itens do spec §8), incluindo rajada HTTP em 2+ rodadas.
7. `npm run gates` verde; verificação manual com `npm run up` + curl + `scripts/burst.sh`.
