# F06 — Contrato de avaliação

## Pré-requisitos de ambiente
- Clone limpo do commit avaliado; `npm run up` (modo padrão). `WEB=http://localhost:3333`.
- Jars: `a.jar` (organizador A), `b.jar` (organizador B), `p.jar` (participante da seed), `q.jar` (participante novo).
- Compras pela vitrine (F04). Para estados que dependem de F07 (evento cancelado, ingresso estornado), usar SQL:
  `scripts/psql.sh "update events set status='cancelled', cancelled_at=now() where id='$E'"` e
  `update tickets set status='refunded' where …`.
- Extrair valores: `curl -s -b a.jar $WEB/org/events/$E | grep -o 'data-testid="panel-[a-z]*"[^<]*'`.

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F06-01 | Como A, criar/publicar E1 (lotação 2, R$ 100,00). Como q comprar com `…0001` (C1) e como p com `…0004` (C2). Após 6 s, A faz `POST /org/events/$E1/checkin -d code=C1` | `200`; `data-testid="checkin-result"` = "Entrada liberada" |
| C-F06-02 | Repetir com C1 | "Ingresso já utilizado" |
| C-F06-03 | Com C2 (pendente, < 30 s) | "Ingresso não confirmado" |
| C-F06-04 | Com `ZZZZZZZZ`; e com o código de um ingresso de outro evento E2 de B | "Ingresso inválido para este evento" nos dois |
| C-F06-05 | Com código em minúsculas/espaços (`" c1 "`) de um ingresso confirmado ainda não usado | normaliza e libera ("Entrada liberada") |
| C-F06-06 | Painel de E1 (com C1 confirmado e com check-in, C2 pendente) | Confirmados 1, Pendentes 1, Check-ins 1, Vagas disponíveis 0, Receita R$ 100,00, Estornados 0 |
| C-F06-07 | A aumenta lotação de E1 para 3 e muda o preço para `150,00`; q compra E1 com `…0001`; após 6 s, painel | Confirmados 2; Vagas disponíveis 0 (lotação 3 − 2 confirmados − C2 pendente; ver nota); Receita R$ 250,00 (100 + 150) |
| C-F06-08 | Após C2 ser recusado (45 s): painel e check-in de C2 | Pendentes 0, Vagas disponíveis 1; C2 → "Ingresso não confirmado" |
| C-F06-09 | Via SQL marcar E1 como cancelado e um confirmado como `refunded`; check-in de um código de E1; painel | "Evento cancelado" (em `checkin-result` ou `checkin-cancelled`); Estornados = 1; Receita não inclui o estornado |
| C-F06-10 | Como B: `POST /org/events/$E1/checkin -d code=C1` e `GET /org/events/$E1` | `404` "Evento não encontrado", sem painel nem dados de E1 |
| C-F06-11 | Visitante e participante: `POST /org/events/$E1/checkin` | visitante `303 → /login`; participante `403` |
| C-F06-12 | `npm run gates` | verde; inclui testes das 5 mensagens, precedências, check-in concorrente e painel (`app/test/checkin*.test.ts`) |

Nota C-F06-07: se C2 já tiver sido recusado no instante da leitura (> 30 s após a compra), Vagas disponíveis = 1. O avaliador
confere o valor de acordo com o estado real dos ingressos naquele instante (R05).

## Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F06-AC01 (R10) | C-F06-01, C-F06-02, C-F06-03, C-F06-04, C-F06-09, C-F06-12 |
| F06-AC02 (R10) | C-F06-01, C-F06-02, C-F06-05, C-F06-12 |
| F06-AC03 (R12) | C-F06-06, C-F06-07, C-F06-08, C-F06-09, C-F06-12 |
| F06-AC04 (R13) | C-F06-10, C-F06-12 |
| **CF-13** (F02 → F06) | C-F06-11 |
| **CF-14** (F03 → F06) | C-F06-07 |
| **CF-15** (F04 → F06) | C-F06-01, C-F06-03, C-F06-04, C-F06-06, C-F06-08 |
