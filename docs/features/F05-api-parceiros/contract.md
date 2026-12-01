# F05 — Contrato de avaliação

## Pré-requisitos de ambiente
- Clone limpo do commit avaliado; `npm run up` (modo padrão). `API=http://localhost:3333`, `KEY=catraca-parceiro-dev-123`.
- Eventos criados/publicados como organizador A pela interface (F03) com cookie jar.
- `H='-H "X-Api-Key: $KEY"'`.

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F05-01 | Nas 3 rotas (`GET /api/partner/events`, `POST /api/partner/events/$E/purchases`, `GET /api/partner/tickets/x`): sem header, e com `X-Api-Key: errada` | `401` e corpo exatamente `{"error":"unauthorized"}` (6 chamadas) |
| C-F05-02 | Com a chave do README (sem nenhuma configuração extra): `curl -s -H "X-Api-Key: $KEY" $API/api/partner/events` | `200` com array JSON |
| C-F05-03 | Criar E1 rascunho (lotação 2, R$ 100,00): listagem; `POST …/$E1/purchases` com corpo válido | E1 ausente; compra → `404 {"error":"event_not_available"}` |
| C-F05-04 | Publicar E1: listagem | E1 com `id`, `name`, `startsAt` (ISO com offset), `priceCents: 10000`, `availableSeats: 2`; nenhum campo faltando |
| C-F05-05 | `POST …/$E1/purchases -d '{"buyerEmail":"t2@example.com","cardNumber":"4000000000000004"}'` | `202` `{"ticketId":"…","code":"<8 chars>","status":"pending"}` em < 1 s; listagem passa a `availableSeats: 1` |
| C-F05-06 | Compra com `4000000000000003` em E1 (agora esgota); listagem; compra seguinte com `…0001`; como participante `GET $WEB/events/$E1` | listagem `availableSeats: 0`; compra → `409 {"error":"sold_out"}`; vitrine mostra "Ingressos esgotados" |
| C-F05-07 | `GET /api/partner/tickets/$T` do ingresso `…0004` aos ~5 s e aos 45 s | `pending` + `checkedIn:false` antes; `declined` depois; E1 volta a ter `availableSeats` 1 |
| C-F05-08 | Ordem dos erros: `{"buyerEmail":"x","cardNumber":"4000000000000001"}` em evento inexistente; `{"cardNumber":"123",…}`; corpo sem `buyerEmail`; corpo `{nao json`; evento inexistente com corpo válido | os 4 primeiros → `422 {"error":"invalid_request"}`; o último → `404 {"error":"event_not_available"}` |
| C-F05-09 | `GET /api/partner/tickets/tkt_naoexiste` | `404 {"error":"ticket_not_found"}` |
| C-F05-10 | Participante compra na vitrine (cartão `…0001`); pegar `ticket-id` e `ticket-code` em "Meus ingressos"; `GET /api/partner/tickets/<id>` após 6 s | `200` com o mesmo `code`, `eventId` do evento, `status:"confirmed"`, `checkedIn:false` |
| C-F05-11 | Ingresso da API com `…0001`: consultar após 6 s | `confirmed` (o gateway trata ingressos da API como os da vitrine) |
| C-F05-12 | Duas rodadas, cada uma em evento novo publicado com lotação 5: o comando `seq 30 \| xargs -P 30 …` do fluxo do avaliador (ou `scripts/burst.sh $E`) | cada rodada: exatamente `5 202` e `25 409`; listagem `availableSeats: 0` |
| C-F05-13 | `npm run gates` | verde; inclui testes de 401, ordem de erros, formato e rajada HTTP (`app/test/partner*.test.ts`) |

## Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F05-AC01 | C-F05-01, C-F05-13 |
| F05-AC02 (R02, R05) | C-F05-03, C-F05-04, C-F05-06 |
| F05-AC03 (R06) | C-F05-05 |
| F05-AC04 (R07) | C-F05-03, C-F05-06, C-F05-08, C-F05-13 |
| F05-AC05 | C-F05-07, C-F05-09, C-F05-10 |
| F05-AC06 (R07) | C-F05-12, C-F05-13 |
| **CF-09** (F01 → F05) | C-F05-02 |
| **CF-10** (F03 → F05) | C-F05-03, C-F05-04 |
| **CF-11** (F04 → F05) | C-F05-06, C-F05-07, C-F05-11 |
| **CF-12** (F04 → F05) | C-F05-10 |
