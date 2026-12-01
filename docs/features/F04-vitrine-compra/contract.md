# F04 — Contrato de avaliação

## Pré-requisitos de ambiente
- Clone limpo do commit avaliado; `npm run up` **sem nenhuma variável extra** (modo padrão, escala 1). `WEB=http://localhost:3333`.
- Jars: `a.jar` (organizador A), `p.jar` (participante da seed), `q.jar` (participante novo criado via `/signup`).
- Eventos criados e publicados como A pela área do organizador (F03): `POST /org/events` + `POST /org/events/:id/publish`.

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F04-01 | Como A, criar E1 (lotação 2, R$ 100,00) sem publicar; visitante `GET /` e `GET /events/$E1` | E1 não aparece na vitrine; `/events/$E1` → `404` |
| C-F04-02 | Publicar E1; visitante `GET /` e `GET /events/$E1` | E1 aparece na vitrine (`event-card`); página do evento `200` com link "Entre para comprar" e sem formulário de compra |
| C-F04-03 | Visitante `POST /events/$E1/purchase -d cardNumber=4000000000000001` | `303 → /login`; nenhum ingresso criado |
| C-F04-04 | Como q: `time curl -X POST /events/$E1/purchase -d cardNumber=4000000000000001`; imediatamente `GET /me/tickets` | responde em < 1 s com `303 → /me/tickets`; linha com nome E1, status "pendente" e código de 8 caracteres |
| C-F04-05 | Recarregar `/me/tickets` a cada 1 s | status "confirmado" em até 5 s após a compra (e não antes de ~2 s) |
| C-F04-06 | Como p: `/me/tickets` | não mostra o ingresso de q |
| C-F04-07 | Evento E2 (lotação 1): como q comprar com `4000000000000003`; como p `GET /events/$E2` e `POST …/purchase` com `4000000000000001` | página mostra "Ingressos esgotados" (`data-testid="sold-out"`); POST → `409` com "Ingressos esgotados" |
| C-F04-08 | `scripts/psql.sh "select status from tickets where event_id='$E2'"` aos 25 s e aos 45 s da compra 0003 | `pending` aos 25 s; `confirmed` aos 45 s |
| C-F04-09 | Evento E3 (lotação 1): como q comprar com `4000000000000002`; ver página do evento logo depois e após 6 s | logo depois: "Ingressos esgotados"; após a recusa: status "recusado" em Meus ingressos e a página volta a mostrar o formulário (vaga liberada) |
| C-F04-10 | Comprar com `cardNumber=123` e com `4000000000000009` | `123` → `422` "Número do cartão inválido" e nenhum ingresso criado; final `9` → ingresso criado e recusado em ≤ 5 s |
| C-F04-11 | Como A, editar o preço de E1 para `150,00` com um ingresso já vendido; nova compra em E1 (ou evento de lotação maior); `scripts/psql.sh "select price_cents from tickets where event_id='$E1' order by created_at"` | ingresso antigo 10000, novo 15000 |
| C-F04-12 | E1 com 2 ingressos ocupando (lotação 2): como A, editar lotação para 1; depois para 3; como p `GET /events/$E1` | lotação 1 → `422` (vagas ocupadas 2); lotação 3 → aceito e a vitrine volta a oferecer compra |
| C-F04-13 | `scripts/psql.sh "select count(*), count(distinct code) from tickets"` e regex `^[A-HJ-NP-Z2-9]{8}$` | totais iguais; todos os códigos no formato |
| C-F04-14 | `npm run gates` (rodar 3×) | verde nas 3; saída inclui o teste de rajada (10 rodadas de 30 compras em lotação 5 → 5 ok) e os testes da política do gateway |
| C-F04-15 | Ler `app/src/modules/sales/gateway.ts` e o teste da política | faixas 0001/0002 2–5 s, 0003/0004 30–40 s, demais recusa 2–5 s; escala padrão 1 em `docker compose -p catraca exec app printenv GATEWAY_DELAY_SCALE` |

## Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F04-AC01 (R02) | C-F04-01, C-F04-02 |
| F04-AC02 (R06, R08, R09) | C-F04-04, C-F04-05 |
| F04-AC03 (R05, R08) | C-F04-09, C-F04-10 |
| F04-AC04 (R05, R06, R07) | C-F04-07 |
| F04-AC05 | C-F04-10 |
| F04-AC06 (R07) | C-F04-14 |
| F04-AC07 (R09) | C-F04-13 |
| F04-AC08 (R08) | C-F04-08, C-F04-15 |
| **CF-04** (F01 → F04) | C-F04-05, C-F04-08, C-F04-15 |
| **CF-05** (F02 → F04) | C-F04-02, C-F04-03, C-F04-06 |
| **CF-06** (F03 → F04) | C-F04-01, C-F04-02 |
| **CF-07** (F03 → F04) | C-F04-11 |
| **CF-08** (F03 ↔ F04) | C-F04-12 |
