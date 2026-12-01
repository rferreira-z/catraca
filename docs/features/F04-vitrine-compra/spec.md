# F04 — Vitrine e compra · Spec

Wave W4 · Consome: F01 (P1.2, P1.5 config/escala do gateway), F02 (P2.2, P2.3 `requireParticipant`),
F03 (P3.4 `findPublicEvents`/`getPublicEvent`/`lockEvent`, P3.5 `getSeatSummary`/`countOccupied`)
Provê: P4.1–P4.6 · Base: `docs/arquitetura.md` §4, §5, §8, §9

## Decisões técnicas

### Serviço de vendas — `app/src/modules/sales/`
1. `cards.ts`: `isValidCardNumber(s)` (`/^\d{16}$/`), `last4(s)`.
2. `gateway.ts` — gateway simulado:
   - `GATEWAY_POLICY`: `0001 → approved [2000,5000] ms`, `0002 → declined [2000,5000]`, `0003 → approved [30000,40000]`,
     `0004 → declined [30000,40000]`, demais → `declined [2000,5000]`.
   - `interface PaymentGateway { authorize(cardNumber): { outcome: 'approved'|'declined', delayMs: number } }`.
   - `createSimulatedGateway({ delayScale, random = Math.random })` → atraso sorteado uniformemente na faixa × escala.
3. `codes.ts`: `generateTicketCode()` (8 chars do alfabeto da arquitetura §9, `crypto.randomInt`).
4. `service.ts`:
   ```ts
   purchaseTicket(deps: { pool, gateway }, input: { eventId, channel: 'storefront'|'partner',
     buyerUserId?: string, buyerEmail: string, cardNumber: string })
     : Promise<{ ok: true, ticket: Ticket } | { ok: false, error: 'invalid_card'|'event_not_available'|'sold_out' }>
   ```
   Ordem: cartão inválido → `invalid_card` (nada é criado); `withTx`: `lockEvent` → não existe ou `status !== 'published'`
   → `event_not_available`; `countOccupied >= capacity` → `sold_out`; `INSERT tickets` (`pending`, `price_cents` do evento,
   código único: em violação de unique do `code`, `SAVEPOINT`/retry até 5×); `gateway.authorize` →
   `INSERT payment_attempts(ticket_id, outcome, respond_at = now() + delayMs)`; `COMMIT`. **Não espera o gateway** (R06).
   - `getTicketById(db, id)`, `listTicketsByUser(db, userId)` (com nome do evento), `TICKET_STATUS_LABEL`.
5. `worker.ts`:
   - `processDueAttempts(pool, now = new Date())`: seleciona `payment_attempts` com `processed_at IS NULL AND respond_at <= now`
     (limite 50, `FOR UPDATE SKIP LOCKED` na seleção), e para cada um, numa transação própria: `lockEvent(ticket.event_id)`,
     `UPDATE tickets SET status = (approved ? 'confirmed' : 'declined'), updated_at = now() WHERE id = $1 AND status = 'pending'`,
     `UPDATE payment_attempts SET processed_at = now()`. Se o ingresso não está `pending`, só marca processado (R11).
   - `startGatewayWorker({ pool, intervalMs })` → `setInterval` com guarda de reentrância; retorna `stop()`. Registrado em
     `server.ts` via o gancho de jobs de F01. **Não** roda dentro de `createTestApp` (testes chamam `processDueAttempts`).

### Vitrine — `app/src/modules/storefront/`
6. `GET /` (substitui o placeholder de F01): título "Vitrine"; `findPublicEvents`; cada evento em `data-testid="event-card"`
   com nome, data, local, preço e link `/events/:id`. Sem eventos: "Nenhum evento à venda".
7. `GET /events/:id`: `getPublicEvent` senão `404` "Evento não encontrado". `getSeatSummary`: `available === 0` →
   `<p data-testid="sold-out">Ingressos esgotados</p>` no lugar da compra. Senão: participante → formulário
   (`cardNumber`, botão "Comprar"); visitante → link "Entre para comprar" (`/login`); organizador → nada.
8. `POST /events/:id/purchase` (`requireParticipant`): `purchaseTicket({ channel:'storefront', buyerUserId, buyerEmail: user.email })`.
   ok → `303 /me/tickets`; `sold_out` → `409` página do evento com "Ingressos esgotados"; `invalid_card` → `422`
   "Número do cartão inválido"; `event_not_available` → `404`.
9. `GET /me/tickets` (`requireParticipant`): "Meus ingressos", tabela com `data-testid="ticket-row"` por ingresso
   (mais recente primeiro): nome do evento, `data-testid="ticket-status"` (rótulo), `data-testid="ticket-code"`,
   e o id do ingresso (`data-testid="ticket-id"`) para conferência cruzada com a API.

### Testes
10. Unit: política do gateway (5 casos, faixas com escala 1, `random` fixo em 0 e 0.999), `generateTicketCode` (formato, 10k sem
    repetição), `isValidCardNumber`.
11. Integração: compra nasce pending e responde rápido; `processDueAttempts` confirma/recusa; recusa libera vaga;
    pendente ocupa vaga e esgota; cartão inválido não cria; rascunho 404; **rajada**: 10 rodadas × (evento novo de lotação 5,
    30 `purchaseTicket` concorrentes via `Promise.all` com pool de 20 conexões) → exatamente 5 ok e 25 `sold_out`, e
    `count(*) pending+confirmed = 5`; também rajada via `app.inject` em `POST /events/:id/purchase` com 30 participantes.
12. `scripts/burst.sh <eventId> [n=30]` (raiz): reutilizável por F05 para a rajada HTTP; em F04 só o script existe
    (a rota HTTP de parceiro é de F05).
