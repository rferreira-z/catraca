# F05 — API de parceiros · Spec

Wave W5 (paralela com F06) · Consome: F01 (P1.5 `PARTNER_API_KEY`), F03 (P3.4 `findPublicEvents`, P3.5 `getSeatSummary`),
F04 (P4.2 `purchaseTicket`, P4.6 `getTicketById`) · Provê: P5.1–P5.4 · Base: brief "API de parceiros" (contrato fixo)

## Decisões técnicas

1. **Módulo** `app/src/modules/partner/routes.ts`, plugin registrado com `prefix: '/api/partner'`, encapsulado.
2. **Autenticação** (P5.4): hook `onRequest` no plugin: `request.headers['x-api-key'] !== config.partnerApiKey` →
   `401 {"error":"unauthorized"}`. Comparação com `crypto.timingSafeEqual` (tamanhos diferentes → falha). Roda antes de
   qualquer parsing/validação, inclusive para JSON inválido (usar `onRequest`, não `preHandler`).
3. **Content-type parser** do plugin: JSON inválido não pode virar 400 do Fastify; deve virar `422 invalid_request`.
   Implementar com `setErrorHandler` no plugin (erros de parse/validação → 422) ou parser próprio que retorna `null`.
   Corpo ausente/não-objeto → 422.
4. `GET /events` → `200` array de `{ id, name, startsAt: toIsoBR(starts_at), priceCents, availableSeats }` de
   `findPublicEvents` + `getSeatSummary` (uma query agregada é aceitável). Só publicados e não cancelados (R02).
5. `POST /events/:eventId/purchases` — ordem: (a) corpo: `buyerEmail` string com `isEmail`, `cardNumber` string `/^\d{16}$/`,
   senão `422 {"error":"invalid_request"}`; (b) `purchaseTicket({ channel:'partner', buyerEmail, cardNumber })`:
   `event_not_available` → `404 {"error":"event_not_available"}`; `sold_out` → `409 {"error":"sold_out"}`;
   ok → `202 { ticketId, code, status: "pending" }`. Campos extras no corpo são ignorados.
6. `GET /tickets/:ticketId` → `200 { ticketId, code, eventId, status, checkedIn: checked_in_at != null }`;
   inexistente → `404 {"error":"ticket_not_found"}`. Vale para ingressos de qualquer canal.
7. Respostas sempre `application/json; charset=utf-8`. Rotas desconhecidas sob o prefixo com chave válida → 404 JSON `{"error":"not_found"}`.
8. **Testes** (`app/test/partner*.test.ts`): 401 nas 3 rotas (sem header, header errado); listagem (rascunho fora,
   publicado dentro, availableSeats com pendentes); 202 + formato; ordem dos erros (corpo inválido em evento inexistente
   → 422; evento rascunho → 404; esgotado → 409); JSON malformado → 422; ingresso de vitrine consultável; 404 ticket;
   **rajada HTTP** 2+ rodadas × 30 `app.inject` concorrentes em evento novo lotação 5 → 5 × 202 e 25 × 409.
9. README/AGENTS: documentar a chave `catraca-parceiro-dev-123` (se ainda não estiver).
