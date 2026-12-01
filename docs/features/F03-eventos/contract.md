# F03 — Contrato de avaliação

## Pré-requisitos de ambiente
- Clone limpo do commit avaliado; `npm run up`. `WEB=http://localhost:3333`.
- Jars: `a.jar` (login `organizador.a@catraca.dev`), `b.jar` (`organizador.b@catraca.dev`), `p.jar` (`participante@catraca.dev`), senha `catraca123`.
- Datas: `FUT` = um mês à frente no formato `AAAA-MM-DDTHH:MM`; `ONTEM` = ontem.
- Como a venda é de F04, ingressos para os itens de lotação/preço são inseridos via SQL:
  `scripts/psql.sh "insert into tickets(id,event_id,code,status,price_cents,channel,buyer_email,card_last4) values ('tkt_eval000001','$E','EVAL0001','pending',10000,'partner','x@ex.com','0001')"`.

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F03-01 | Como A: `POST /org/events` com `name=E1&startsAt=$FUT&venue=Bar&capacity=2&price=100,00` | `303` para `/org/events/evt_…`; essa página (`200`) mostra o evento com status "rascunho"; `GET /org` lista E1 |
| C-F03-02 | Como A: criar com `startsAt=$ONTEM` | `422` com "A data de início precisa estar no futuro"; nenhum evento criado |
| C-F03-03 | Como A: editar E1 com `startsAt=$ONTEM` | `422` com a mesma mensagem; data não muda |
| C-F03-04 | Criar com `capacity=0` e com `price=0` | `422` com as mensagens de lotação e preço |
| C-F03-05 | `POST /org/events/$E1/publish`; `scripts/psql.sh "select status from events where id='$E1'"` | `303` de volta para a página de gestão; status `published`, página mostra "publicado"; publicar de novo → `409` |
| C-F03-06 | Inserir 2 ingressos `pending`/`confirmed` em E1 (SQL acima); editar lotação para 1; depois para 3 | lotação 1 → `422` "A lotação não pode ser menor que as vagas ocupadas (2)"; lotação 3 → aceito (`303`), página mostra 3 |
| C-F03-07 | Com o ingresso inserido a 10000, editar o preço para `150,00`; `scripts/psql.sh "select price_cents from tickets where event_id='$E1'"` e `select price_cents from events …` | evento 15000; ingressos continuam 10000 |
| C-F03-08 | Como B: `GET /org` e `GET /org/events/$E1` | lista sem E1; página `404` com "Evento não encontrado" e **sem** o nome, local ou números de E1 |
| C-F03-09 | Como B: `POST /org/events/$E1` (edição) e `POST /org/events/$E1/publish` | `404`; E1 inalterado no banco |
| C-F03-10 | Visitante e participante: `GET /org/events/new`, `GET /org/events/$E1`, `POST /org/events` | visitante `303 → /login`; participante `403`; nenhum dado de E1 |
| C-F03-11 | `npm run down && npm run up`; como A, `GET /org/events/$E1` | E1 continua lá na mesma URL, com os dados editados |
| C-F03-12 | `npm run gates` | verde; existem testes de validação R01, publicação, lotação vs. ocupadas, preço e isolamento (`app/test/events*.test.ts`) |

## Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F03-AC01 (R01, R02, R04) | C-F03-01 |
| F03-AC02 (R01) | C-F03-02, C-F03-03, C-F03-04, C-F03-12 |
| F03-AC03 (R02) | C-F03-05, C-F03-12 |
| F03-AC04 (R03, R05) | C-F03-06, C-F03-12 |
| F03-AC05 (R03) | C-F03-07, C-F03-12 |
| F03-AC06 (R13) | C-F03-08, C-F03-09, C-F03-12 |
| **CF-02** (F01 → F03) | C-F03-11 |
| **CF-03** (F02 → F03) | C-F03-08, C-F03-10 |
