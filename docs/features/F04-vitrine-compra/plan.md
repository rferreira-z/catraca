# F04 — Plano

1. `sales/cards.ts`, `sales/codes.ts`, `sales/gateway.ts` + testes unitários.
2. `sales/service.ts` (`purchaseTicket`, `getTicketById`, `listTicketsByUser`, rótulos) + testes de integração.
3. `sales/worker.ts` (`processDueAttempts`, `startGatewayWorker`) + registro em `server.ts`; testes (confirmar, recusar,
   não tocar ingresso não-pendente).
4. Teste de rajada repetido (10 rodadas) no serviço e via HTTP da vitrine.
5. `storefront/routes.ts`: `/`, `/events/:id`, `POST /events/:id/purchase`, `/me/tickets`; registrar em `app.ts`.
6. Testes de integração da vitrine (visitante, participante, organizador; esgotado; inválido; meus ingressos só do dono).
7. `scripts/burst.sh`.
8. `npm run gates` verde; verificação manual com `npm run up` (escala 1): compra 0001 confirma em ≤ 5 s.
