# F03 — Plano

1. `events/validation.ts` + testes unitários (data passada, lotação 0/1.5/"x", preço 0/"abc", formatos de preço).
2. `events/repo.ts` e `events/seats.ts` (+ `insertTicket` em `test/helpers.ts` para simular ingressos).
3. `events/service.ts` (create/edit/publish com `lockEvent` e checagem de ocupadas).
4. `events/management.ts` (registro de seções + seções details/edit/publish).
5. `events/routes.ts`; remover placeholder `/org` de F02; registrar em `app.ts` depois de auth.
6. Testes de integração: fluxo criar→editar→publicar; 404 para outro organizador (GET e POSTs); participante 403;
   lotação abaixo das ocupadas 422 e acima 200; preço novo não altera `tickets.price_cents`; `findPublicEvents`.
7. `npm run gates` verde; verificação manual com `npm run up` + curl.
