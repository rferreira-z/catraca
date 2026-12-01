# F07 — Contrato de avaliação

## Pré-requisitos de ambiente
- Clone limpo do commit avaliado; `npm run up` (modo padrão). `WEB=API=http://localhost:3333`, `KEY=catraca-parceiro-dev-123`.
- Jars: `a.jar` (organizador A), `b.jar` (organizador B), `p.jar` (participante da seed).

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F07-01 | Como A, criar E0 rascunho; `POST /org/events/$E0/cancel` | `409` "Só eventos publicados podem ser cancelados"; E0 continua rascunho |
| C-F07-02 | Como A, criar/publicar E3 (lotação 5, R$ 50,00); comprar pela API com `…0003` (T5) e logo depois `…0001` (T6, código C6); esperar T6 `confirmed`; antes de 30 s da compra de T5, `POST /org/events/$E3/cancel` | `303 → /org/events/$E3`; página mostra status "cancelado" e `event-cancelled` |
| C-F07-03 | Em até 10 s do cancelamento: `GET /api/partner/tickets/$T6` e `$T5` | T6 `refunded`, T5 `cancelled` |
| C-F07-04 | Listagem da API e vitrine (`GET /`, `GET /events/$E3`); `POST /api/partner/events/$E3/purchases` válido; como p `POST /events/$E3/purchase` | E3 ausente nas duas; `/events/$E3` → `404`; API → `404 {"error":"event_not_available"}`; vitrine → `404` |
| C-F07-05 | Página de gestão de E3; `POST /org/events/$E3` (edição válida); `POST /org/events/$E3/publish`; `POST /org/events/$E3/cancel` | sem formulário de edição nem botão de publicar/cancelar; os três POSTs → `409`; dados inalterados |
| C-F07-06 | Passados 45 s da compra de T5: `GET /api/partner/tickets/$T5` | continua `cancelled` |
| C-F07-07 | Check-in de C6 em E3 | "Evento cancelado" (em `checkin-result` ou no lugar do campo) |
| C-F07-08 | Painel de E3 | Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita R$ 0,00, Estornados 1 |
| C-F07-09 | Participante compra na vitrine um evento E6 com `…0001`, A cancela E6 depois da confirmação; participante abre "Meus ingressos" | ingresso com rótulo "estornado" |
| C-F07-10 | Como B: `POST /org/events/$E3/cancel` em evento publicado de A (criar E7 para isso) | `404`; E7 continua publicado |
| C-F07-11 | `npm run flow` (fluxo do avaliador automatizado, passos 2–16) com o produto em modo padrão | todas as verificações `PASS`, código 0 (inclui compras pela API contando na lotação, painel, check-in e cancelamento) |
| C-F07-12 | `npm run gates` | verde; inclui testes de transição, irreversibilidade, resposta tardia, corrida cancelamento × worker e integração com API/check-in/painel (`app/test/cancellation*.test.ts`) |

## Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F07-AC01 (R11) | C-F07-01, C-F07-05, C-F07-12 |
| F07-AC02 (R11) | C-F07-02, C-F07-03, C-F07-12 |
| F07-AC03 (R05) | C-F07-08 |
| **CF-16** (F03 → F07) | C-F07-05 |
| **CF-17** (F04 → F07) | C-F07-04, C-F07-09 |
| **CF-18** (F04 → F07) | C-F07-06, C-F07-12 |
| **CF-19** (F05 → F07) | C-F07-03, C-F07-04 |
| **CF-20** (F06 → F07) | C-F07-07, C-F07-08 |
| **CF-21** (integração F05 + F06 → F07) | C-F07-02, C-F07-08, C-F07-11, C-F07-12 |
