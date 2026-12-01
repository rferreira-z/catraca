# F03 — Eventos do organizador · Spec

Wave W3 · Consome: F01 (P1.2 schema, P1.4 layout), F02 (P2.2 `request.user`, P2.3 `requireOrganizer`)
Provê: P3.1–P3.5 · Base: `docs/arquitetura.md` §3, §4, §8

## Decisões técnicas

1. **Módulo** `app/src/modules/events/`:
   - `repo.ts` (acesso a dados, recebe `Queryable` = pool ou client de transação):
     - `insertEvent`, `updateEvent`, `setStatus`
     - `getEventById(db, id)`; `getEventForOrganizer(db, id, organizerId)` → evento ou `null` (outro dono = `null`)
     - `listEventsByOrganizer(db, organizerId)` (ordem por `starts_at`)
     - `findPublicEvents(db)` → `status = 'published'` (nunca draft/cancelled), ordem por `starts_at`
     - `getPublicEvent(db, id)` → evento só se `published`
     - `lockEvent(tx, id)` → `SELECT * FROM events WHERE id=$1 FOR UPDATE` (ver arquitetura §4)
   - `seats.ts`: `getSeatSummary(db, eventOrId)` → `{ capacity, occupied, available }` com
     `occupied = count(tickets pending|confirmed)` e `available = status==='cancelled' ? 0 : max(capacity-occupied,0)` (R05).
     Também `countOccupied(db, eventId)`.
   - `validation.ts`: `validateEventInput(form, now)` → `{ ok, value: {name, startsAt, venue, capacity, priceCents} } | { ok:false, errors }`.
     Regras R01: todos os campos obrigatórios; `startsAt` via `parseLocalDateTime` e **> now**; `capacity` inteiro ≥ 1;
     `price` via `parseReais`, > 0.
   - `service.ts`: `createEvent(organizerId, input)` (status `draft`, id `evt_…`); `editEvent(organizerId, id, input)` em
     transação com `lockEvent`: evento cancelado → erro `cancelled`; `capacity < countOccupied` → erro
     `capacity_below_occupied` (com N); atualiza todos os campos (preço novo não toca `tickets.price_cents`, R03);
     `publishEvent(organizerId, id)`: só `draft → published` (outros → erro `invalid_status`).
   - `management.ts`: registro de seções `registerManagementSection({ id, order, render(ctx) })` e
     `renderManagementPage(ctx)`. F03 registra: `details` (order 10: dados + `data-testid="event-status"`),
     `edit` (order 20: formulário de edição, omitido se cancelado), `publish` (order 30: botão "Publicar" só se draft).
     F06 registra check-in (60) e painel (70); F07 registra cancelamento (40).
     `ctx = { event, organizer, flash?: { kind: 'error'|'info', message, testid? }, request }`.
   - `routes.ts`: `GET /org` (substitui o placeholder de F02), `GET /org/events/new`, `POST /org/events`,
     `GET /org/events/:id`, `POST /org/events/:id`, `POST /org/events/:id/publish` — todas com `requireOrganizer`.
     Evento não encontrado ou de outro organizador → `404` com "Evento não encontrado", sem dados.
     Erro de validação/regra → re-renderiza a página de gestão com o `flash` de erro e status 422/409.
2. **Rótulos de status do evento**: draft "rascunho", published "publicado", cancelled "cancelado".
3. **Mensagens** (exatas): "A data de início precisa estar no futuro"; "A lotação deve ser um número inteiro maior ou igual a 1";
   "O preço deve ser maior que zero"; "A lotação não pode ser menor que as vagas ocupadas (N)";
   "Evento cancelado não pode ser editado"; "Só eventos em rascunho podem ser publicados".
4. **Página de gestão mostra** nome, data (formato `dd/mm/aaaa HH:MM`), local, lotação, preço (`R$ 100,00`) e status;
   formulário de edição pré-preenchido (`startsAt` em `toInputValue`, preço `100,00`).
5. **Testes**: validação (unit), criar/editar/publicar (integração), isolamento por organizador, lotação vs. ocupadas
   usando `insertTicket` do helper (ingresso inserido direto no banco, já que a venda é de F04), preço novo não muda
   ingresso antigo, persistência.
