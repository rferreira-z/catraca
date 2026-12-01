# F07 — Cancelamento · Spec

Wave W6 · Consome: F03 (P3.2 ciclo de vida/edição, P3.3 página de gestão, P3.4 `lockEvent`), F04 (P4.1 vitrine, P4.2 compra,
P4.3 worker do gateway), F05 (P5.1–P5.3 API), F06 (P6.1 check-in, P6.2 painel) · Provê: P7.1–P7.3
Base: `docs/arquitetura.md` §4 (transação de cancelamento), §8

## Decisões técnicas

1. **Módulo** `app/src/modules/cancellation/`.
2. `service.ts` — `cancelEvent(pool, organizerId, eventId)` em uma transação:
   `lockEvent` → evento inexistente/de outro organizador → `not_found`; `status !== 'published'` → `invalid_status`
   (rascunho não é cancelável; cancelado de novo também não);
   `UPDATE events SET status='cancelled', cancelled_at=now(), updated_at=now()`;
   `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at=now()
    WHERE event_id=$1 AND status IN ('pending','confirmed')`; retorna `{ refunded, cancelled }`.
   As transições acontecem **na própria requisição** (bem abaixo dos 10 s de R11). Ingresso com check-in feito e confirmado
   também vira `refunded` (o campo `checked_in_at` é mantido).
3. **Resposta tardia do gateway**: garantida pelo worker de F04 (`WHERE status='pending'` sob `lockEvent`). F07 adiciona teste de
   regressão: compra 0003 → cancelar → `processDueAttempts` no futuro → continua `cancelled`; e o inverso (gateway processa sob lock
   antes do cancelamento → `confirmed` vira `refunded`).
4. **Imutabilidade** (verificar e, se faltar, completar nas features de origem):
   - F03 `editEvent` e `publishEvent` já rejeitam cancelado (409); a seção de edição/publicação some quando cancelado.
   - F04 `purchaseTicket` exige `published` → cancelado dá `event_not_available`; vitrine e `/events/:id` filtram por `published`.
   - F05 listagem/compra seguem F04/F03.
   - F06 check-in devolve "Evento cancelado" para códigos do evento; seção de check-in mostra "Evento cancelado".
   - Painel: `available = 0` em cancelado (`getSeatSummary`).
5. **Rota** `POST /org/events/:id/cancel` (`requireOrganizer`): ok → `303 /org/events/:id`; `not_found` → `404` "Evento não encontrado";
   `invalid_status` → `409` página de gestão com "Só eventos publicados podem ser cancelados".
6. **Seção** `cancel` (order 40) na página de gestão: se `published`, formulário com botão "Cancelar evento" e aviso
   "O cancelamento é irreversível"; se `cancelled`, texto `data-testid="event-cancelled"` "Evento cancelado em dd/mm/aaaa HH:MM".
7. **Fluxo do avaliador automatizado** — `scripts/evaluator-flow.mjs` (Node ≥ 20, sem dependências, `fetch` + cookies manuais):
   executa os passos 2–16 do "Fluxo do avaliador" do brief contra `$WEB`/`$API` (padrão `http://localhost:3333`) com tempos
   reais do gateway, imprime `PASS/FAIL` por verificação e sai ≠ 0 se algo falhar. Opção `--fast` não existe: o fluxo é o do
   avaliador. Script na raiz: `npm run flow`.
8. **Testes** (`app/test/cancellation*.test.ts`): transições; irreversibilidade (editar/publicar/cancelar de novo → 409); rascunho não
   cancela; outro organizador → 404; resposta tardia (aprovada e recusada) não muda; corrida cancelamento × worker (repetir 20× com
   `Promise.all([cancelEvent, processDueAttempts])` → nunca sobra `confirmed`/`pending` em evento cancelado); integração com vitrine,
   API (listagem/404/consulta), check-in e painel, incluindo ingressos comprados pela API.
