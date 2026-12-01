# F06 — Check-in e painel · Spec

Wave W5 (paralela com F05) · Consome: F02 (P2.3 `requireOrganizer`), F03 (P3.3 registro de seções da página de gestão,
P3.4 `getEventForOrganizer`/`lockEvent`, P3.5 `getSeatSummary`), F04 (P4.2 ingressos/status, P4.4 códigos)
Provê: P6.1–P6.3 · Base: `docs/arquitetura.md` §4, §8

## Decisões técnicas

1. **Módulo** `app/src/modules/checkin/`.
2. `service.ts`:
   - `CHECKIN_MESSAGES = { invalid: 'Ingresso inválido para este evento', cancelled: 'Evento cancelado',
     notConfirmed: 'Ingresso não confirmado', alreadyUsed: 'Ingresso já utilizado', ok: 'Entrada liberada' }`.
   - `checkIn(pool, eventId, rawCode)` → `{ result: keyof CHECKIN_MESSAGES, message }`. Em transação com `lockEvent(eventId)`:
     código normalizado (`trim().toUpperCase()`); busca `tickets` por `code`; **ordem R10**: (1) não existe ou
     `ticket.event_id !== eventId` → `invalid`; (2) `event.status === 'cancelled'` → `cancelled`; (3) `ticket.status !== 'confirmed'`
     → `notConfirmed`; (4) `checked_in_at` não nulo → `alreadyUsed`; (5) `UPDATE tickets SET checked_in_at = now()
     WHERE id=$1 AND checked_in_at IS NULL` → `ok`. Código vazio → `invalid`.
   - `getEventDashboard(db, eventId)` → `{ confirmed, pending, checkins, available, revenueCents, refunded }` com uma query:
     `confirmed = count(status='confirmed')` (inclui check-in), `pending = count(status='pending')`,
     `checkins = count(status='confirmed' AND checked_in_at IS NOT NULL)`, `revenueCents = sum(price_cents) FILTER (status='confirmed')`
     (nunca soma `refunded`), `refunded = count(status='refunded')`, `available` = `getSeatSummary(...).available` (R05).
3. `routes.ts` (`requireOrganizer`):
   - `POST /org/events/:id/checkin` (campo `code`): `getEventForOrganizer` → `null` → `404` "Evento não encontrado" sem dados.
     Senão `checkIn` e re-renderiza a página de gestão (`renderManagementPage`) com `flash = { kind:'info', message, testid:'checkin-result' }`
     — o HTML deve conter `<… data-testid="checkin-result">MENSAGEM</…>` com a mensagem exata. Status HTTP 200.
4. Seções registradas em `events/management.ts` (sem editar o HTML de F03):
   - `checkin` (order 60): título "Check-in", resultado do último check-in (flash `checkin-result`), formulário com campo
     `code` e botão "Validar". Se o evento está cancelado, mostra `Evento cancelado` no lugar do formulário
     (`data-testid="checkin-result"` não é usado nesse caso; usar `data-testid="checkin-cancelled"`).
   - `panel` (order 70): título "Painel", `<dl>` com rótulos "Confirmados", "Pendentes", "Check-ins", "Vagas disponíveis",
     "Receita", "Estornados" e valores com `data-testid` `panel-confirmed`, `panel-pending`, `panel-checkins`,
     `panel-available`, `panel-revenue` (`formatBRL`, ex. `R$ 350,00`), `panel-refunded`.
5. **Testes** (`app/test/checkin*.test.ts`): cada mensagem de R10 isolada e as precedências (código de outro evento em evento
   cancelado → inválido; pendente em evento cancelado → cancelado; confirmado já usado em evento cancelado → cancelado;
   recusado → não confirmado; já usado → já utilizado); check-in concorrente do mesmo código (2 em paralelo → 1 liberada,
   1 já utilizado); painel com mistura de status (pending/confirmed/checked-in/declined/cancelled/refunded) e preços diferentes;
   isolamento entre organizadores (404) e guardas (visitante 303, participante 403). Evento cancelado nos testes é criado
   via SQL (o cancelamento é de F07).
