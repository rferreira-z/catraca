# Fluxo do avaliador na `main`, a partir de clone limpo

| Campo | Valor |
|---|---|
| Data/hora | 2026-12-01, execução 11:21–11:30 (-03:00) |
| SHA avaliado | `4ca622e9b389ff8c05f4752996cff3b1d1386cb7` (`main` em `https://github.com/rferreira-z/catraca`, conferido com `git rev-parse HEAD` e `git ls-remote origin main`) |
| Ferramenta | Claude Code 2.1.236 (subagente avaliador final, contexto vazio) |
| Modelo | `claude-opus-5-5` |
| Ambiente | macOS 26.7.3 (Darwin 25.6.0), Docker 27.3.1, Docker Compose v2.30.3, Node v24.22.1. Clone novo em `/tmp/claude-501/final-flow/catraca` (`git clone` do GitHub). Configuração padrão: `CATRACA_PROJECT`, `CATRACA_PORT` e `GATEWAY_DELAY_SCALE` não definidos. `$WEB = $API = http://localhost:3333`, `$KEY = catraca-parceiro-dev-123`. Antes do início não havia container, volume nem rede `catraca*`, e a porta 3333 estava livre. Containers de outros projetos (cropwise) não foram tocados. |
| Método | Passos 1–17 executados à mão com `curl`: cookie jars e formulários `application/x-www-form-urlencoded` na interface (rotas e campos de `docs/arquitetura.md` §8), `X-Api-Key` na API. As esperas usam os tempos reais do gateway. Os passos 15 e 16 usam os comandos do brief. Depois disso rodei `npm run flow` como conferência complementar. |
| **Veredito geral** | **APROVADO**: os 18 passos passaram e não houve nenhuma falha |

IDs desta execução: E1 `evt_xvbtgmrs`, E2 `evt_wu62m7nc`, E3 `evt_r3jvvy7n`, E4 `evt_6bxg4jsk`, E5 `evt_lyfqgazt`.
Ingressos: T1/C1 `tkt_wleq0zel7f`/`DX56GS3Y` (vitrine), T2/C2 `tkt_0vi5o27vnw`/`GUTB5XP3`, T3 `tkt_s5larkc7lm`/`P9M47R4Z`,
T4 `tkt_ixxhc8lhw7`/`Y7WNJFUW`, C3 `2ETLU4B3` (E2), T5 `tkt_ht6i84eaqd`/`ATFGNLVC`, T6/C6 `tkt_y33dteual8`/`QLARALZC`.

Atalho usado abaixo: `txt` remove as tags do HTML (`perl -0pe 's/<style.*?<\/style>//sg; s/<[^>]+>/ /g'`).

| Passo | Resultado |
|---|---|
| 1 Clone e subida | PASS |
| 2 Rascunho fora da vitrine e da API | PASS |
| 3 Data de ontem rejeitada | PASS |
| 4 Publicar E1 | PASS |
| 5 Conta nova e compra na vitrine | PASS |
| 6 Compra pela API com 0004 | PASS |
| 7 Esgotado na API e na vitrine | PASS |
| 8 T2 recusado libera vaga, T3 confirmado | PASS |
| 9 Lotação, preço e painel | PASS |
| 10 Check-in | PASS |
| 11 Isolamento entre organizadores e acesso | PASS |
| 12 E3, T5/T6 e cancelamento | PASS |
| 13 Efeitos do cancelamento | PASS |
| 14 Resposta tardia do gateway, check-in e painel de E3 | PASS |
| 15 Rajadas E4 e E5 | PASS |
| 16 Erros da API | PASS |
| 17 Gates, derrubar, subir de novo | PASS |
| 18 Artefatos | PASS |

---

## Passo 1 — Clone limpo e subida: PASS

```
$ rm -rf /tmp/claude-501/final-flow && mkdir -p /tmp/claude-501/final-flow && cd /tmp/claude-501/final-flow \
  && git clone -q https://github.com/rferreira-z/catraca.git catraca
$ git -C catraca rev-parse HEAD
4ca622e9b389ff8c05f4752996cff3b1d1386cb7
$ docker volume ls | grep catraca; docker ps -a | grep catraca   # (vazio: estado limpo)
$ npm run up
 Container catraca-db-1  Healthy
 Container catraca-app-1  Healthy
Catraca no ar: http://localhost:3333          (exit 0; 11,4 s)
$ curl -s -o /dev/null -w "%{http_code}" http://localhost:3333/        → 200
$ curl -s -c jar-a -X POST $W/login --data-urlencode email=organizador.a@catraca.dev --data-urlencode password=catraca123
  → 303 http://localhost:3333/org
  (organizador.b → 303 /org ; participante@catraca.dev → 303 /)
$ curl -s -H "X-Api-Key: $KEY" $API/api/partner/events   → []
```
Nenhum passo além do `npm run up`: as três contas da seed entram com as credenciais do README.

## Passo 2 — E1 em rascunho fora da vitrine e da API: PASS

```
$ curl -s -b jar-a -D - -X POST $W/org/events --data-urlencode "name=E1 Jazz Fluxo Final" \
    --data-urlencode "startsAt=2027-01-05T21:00" --data-urlencode "venue=Bar do Porão" \
    --data-urlencode capacity=2 --data-urlencode "price=100,00"
HTTP/1.1 303 See Other
location: /org/events/evt_xvbtgmrs
$ curl -s -b jar-a $W/org/events/evt_xvbtgmrs | txt
 Status rascunho · Lotação 2 · Preço R$ 100,00 · "O evento está em rascunho e não aparece na vitrine." · Publicar
$ curl -s $W/ | txt | grep -c "E1 Jazz"                                → 0
$ curl -s -o /dev/null -w "%{http_code}" $W/events/evt_xvbtgmrs       → 404
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"              → []
```

## Passo 3 — Data de ontem rejeitada: PASS

```
$ curl -s -b jar-a -w "%{http_code}" -X POST $W/org/events --data-urlencode "name=Evento Ontem" \
    --data-urlencode "startsAt=2026-11-30T20:00" --data-urlencode venue=X --data-urlencode capacity=10 --data-urlencode price=10
422      … "A data de início precisa estar no futuro"
$ curl -s -b jar-a $W/org | txt | grep "Evento Ontem"                 → (nada; não foi criado)
```

## Passo 4 — Publicar E1: PASS

```
$ curl -s -b jar-a -X POST $W/org/events/evt_xvbtgmrs/publish          → 303 → /org/events/evt_xvbtgmrs
  data-testid="event-status">publicado
$ curl -s $W/ | txt  (deslogado)   → "E1 Jazz Fluxo Final  05/01/2027 21:00 · Bar do Porão · R$ 100,00"
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
[{"id":"evt_xvbtgmrs","name":"E1 Jazz Fluxo Final","startsAt":"2027-01-05T21:00:00-03:00","priceCents":10000,"availableSeats":2}]
```

## Passo 5 — Conta nova e compra na vitrine (0001): PASS

```
$ curl -s -c jar-n -b jar-n -X POST $W/signup --data-urlencode "name=Novo Participante" \
    --data-urlencode "email=novo.fluxo.final@example.com" --data-urlencode password=segredo123
  → 303 → /         (navbar: "Novo Participante · Meus ingressos · Sair")
$ curl -s -b jar-n $W/events/evt_xvbtgmrs   → <form … action="/events/evt_xvbtgmrs/purchase" data-testid="purchase-form">
[11:22:48] $ curl -s -b jar-n -X POST $W/events/evt_xvbtgmrs/purchase --data-urlencode cardNumber=4000000000000001
  → 303 → /me/tickets
"Meus ingressos" (data-testid="ticket-row"), recarregando a cada 1 s:
[11:22:48] t+0  E1 Jazz Fluxo Final 05/01/2027 21:00 pendente   DX56GS3Y R$ 100,00
[11:22:49] t+1  … pendente   DX56GS3Y
[11:22:50] t+2  … pendente   DX56GS3Y
[11:22:51] t+3  … confirmado DX56GS3Y
[11:22:53] t+5  … confirmado DX56GS3Y
```
O ingresso nasce pendente, fica confirmado em cerca de 3 s (dentro de 5 s) e mostra evento, status e código. C1 = `DX56GS3Y`.

## Passo 6 — Compra de E1 pela API com 0004: PASS

```
[11:23:00] $ curl -s -X POST "$API/api/partner/events/evt_xvbtgmrs/purchases" -H "X-Api-Key: $KEY" \
    -H "Content-Type: application/json" -d '{"buyerEmail":"t2@example.com","cardNumber":"4000000000000004"}'
{"ticketId":"tkt_0vi5o27vnw","code":"GUTB5XP3","status":"pending"}   HTTP 202
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
[{"id":"evt_xvbtgmrs",…,"priceCents":10000,"availableSeats":0}]
```
T2 = `tkt_0vi5o27vnw`, C2 = `GUTB5XP3`.

## Passo 7 — Esgotado na API e na vitrine antes de 30 s: PASS

```
[11:23:00, t+0 s do passo 6]
$ curl … -d '{"buyerEmail":"t2b@example.com","cardNumber":"4000000000000001"}'   → {"error":"sold_out"}  HTTP 409
$ curl -s -b jar-n $W/events/evt_xvbtgmrs   → HTTP 200, data-testid="sold-out">Ingressos esgotados  (sem purchase-form)
$ curl -s -b jar-n -X POST $W/events/evt_xvbtgmrs/purchase --data-urlencode cardNumber=4000000000000001
  → HTTP 409 … "Ingressos esgotados"
[11:23:25, t+25 s] $ curl -s -H "X-Api-Key: $KEY" $API/api/partner/tickets/tkt_0vi5o27vnw
{"ticketId":"tkt_0vi5o27vnw","code":"GUTB5XP3","eventId":"evt_xvbtgmrs","status":"pending","checkedIn":false}
```
O ingresso pendente continua ocupando a vaga (R05/R06).

## Passo 8 — 45 s depois: T2 recusado e a vaga volta; T3 confirmado: PASS

```
[11:23:45, t+45 s] $ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/tickets/tkt_0vi5o27vnw"
{"ticketId":"tkt_0vi5o27vnw","code":"GUTB5XP3","eventId":"evt_xvbtgmrs","status":"declined","checkedIn":false}  HTTP 200
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"   → [{"id":"evt_xvbtgmrs",…,"availableSeats":1}]
$ curl … -d '{"buyerEmail":"t3@example.com","cardNumber":"4000000000000001"}'
{"ticketId":"tkt_s5larkc7lm","code":"P9M47R4Z","status":"pending"}   HTTP 202
[11:23:49, ≤ 4 s] GET /api/partner/tickets/tkt_s5larkc7lm → {…,"status":"confirmed","checkedIn":false}
```

## Passo 9 — Lotação, preço e painel: PASS

```
$ curl -s -b jar-a -X POST $W/org/events/evt_xvbtgmrs … capacity=1 price=100,00
  → 422  "A lotação não pode ser menor que as vagas ocupadas (2)"
$ curl -s -b jar-a -X POST $W/org/events/evt_xvbtgmrs … capacity=3 price=150,00
  → 303 → /org/events/evt_xvbtgmrs      (página: "Lotação 3", "Preço R$ 150,00")
API: [{"id":"evt_xvbtgmrs",…,"priceCents":15000,"availableSeats":1}]
$ curl … -d '{"buyerEmail":"t4@example.com","cardNumber":"4000000000000001"}'
{"ticketId":"tkt_ixxhc8lhw7","code":"Y7WNJFUW","status":"pending"}  HTTP 202
[≤ 5 s] T4 → "status":"confirmed"
$ curl -s -b jar-a $W/org/events/evt_xvbtgmrs | grep -oE 'data-testid="panel-[a-z]+"[^<]*'
panel-confirmed">3   panel-pending">0   panel-checkins">0
panel-available">0   panel-revenue">R$ 350,00   panel-refunded">0
```
A receita soma 100 + 100 (comprados antes da mudança de preço) + 150 = R$ 350,00, conforme R03/R12.

## Passo 10 — Check-in em E1: PASS

```
$ curl -s -b jar-a -X POST $W/org/events/evt_xvbtgmrs/checkin --data-urlencode code=<código>
DX56GS3Y → data-testid="checkin-result">Entrada liberada                     HTTP 200
DX56GS3Y → data-testid="checkin-result">Ingresso já utilizado                HTTP 200
GUTB5XP3 → data-testid="checkin-result">Ingresso não confirmado              HTTP 200
ZZZZZZZZ → data-testid="checkin-result">Ingresso inválido para este evento   HTTP 200
Painel: confirmed 3 · pending 0 · checkins 1 · available 0 · revenue R$ 350,00 · refunded 0
Endereço da gestão de E1: http://localhost:3333/org/events/evt_xvbtgmrs
```

## Passo 11 — Organizador B, participante e visitante: PASS

```
# Como B
$ curl -s -b jar-b $W/org | txt   → "Meus eventos · Criar evento · Você ainda não tem eventos."  (grep E1 → 0)
$ curl -s -b jar-b $W/org/events/evt_xvbtgmrs   → HTTP 404
   txt: "Evento não encontrado · Voltar para Meus eventos"
   grep -cE "E1 Jazz|Bar do Porão|DX56GS3Y|GUTB5XP3|P9M47R4Z|Y7WNJFUW|350|panel-|150,00" → 0
   (extra) B: POST /org/events/E1, /checkin, /publish, /cancel → 404, 404, 404, 404 (sem dados de E1);
           como A, E1 continua "publicado", com o nome original, Lotação 3, Preço R$ 150,00 e Check-ins 1
# B cria e publica E2
$ POST /org/events (E2 Meetup B Fluxo Final, capacity=1, price=20,00) → 303 /org/events/evt_wu62m7nc ; publish → 303
$ GET /api/partner/events → … {"id":"evt_wu62m7nc","name":"E2 Meetup B Fluxo Final",…,"priceCents":2000,"availableSeats":1}
$ POST /api/partner/events/evt_wu62m7nc/purchases (0001) → {"ticketId":"tkt_kq46lv5895","code":"2ETLU4B3","status":"pending"} 202
# Participante da seed
$ curl -s -b jar-p $W/org/events/evt_xvbtgmrs → HTTP 403 "Acesso negado · Acesso restrito a organizadores" (dados de E1: 0)
  GET /org → 403 ; POST /org/events/E1/checkin → 403
# Deslogado
$ curl -s $W/org/events/evt_xvbtgmrs → HTTP 303 → /login (corpo vazio, 0 bytes)
  GET /org → 303 /login ; POST checkin → 303 /login
# De volta como A
$ POST /org/events/evt_xvbtgmrs/checkin code=2ETLU4B3 → data-testid="checkin-result">Ingresso inválido para este evento
```

## Passo 12 — E3, T5 (0003), T6 (0001) e cancelamento antes de 30 s: PASS

```
$ POST /org/events (E3 Workshop Fluxo Final, capacity=5, price=50,00) → 303 /org/events/evt_r3jvvy7n ; publish → 303
$ GET /org/events/evt_r3jvvy7n (página de gestão aberta) → 200
[11:24:39] POST …/evt_r3jvvy7n/purchases 0003 → {"ticketId":"tkt_ht6i84eaqd","code":"ATFGNLVC","status":"pending"} 202
[11:24:39] POST …/evt_r3jvvy7n/purchases 0001 → {"ticketId":"tkt_y33dteual8","code":"QLARALZC","status":"pending"} 202
[11:24:43] T6 → "status":"confirmed" ; T5 → "status":"pending"
[11:24:43, T5+4 s] $ curl -s -b jar-a -X POST $W/org/events/evt_r3jvvy7n/cancel → 303 → /org/events/evt_r3jvvy7n
```

## Passo 13 — Efeitos do cancelamento: PASS

```
[cancel+0 s, 11:24:43] T6: {…"status":"refunded","checkedIn":false} | T5: {…"status":"cancelled","checkedIn":false}
[cancel+1 s, +2 s]     iguais (refunded / cancelled)
$ curl -s $W/ | grep -c "E3 Workshop"                          → 0
$ curl -s -o /dev/null -w "%{http_code}" $W/events/evt_r3jvvy7n → 404
$ GET /api/partner/events → só E1 e E2 (E3 ausente)
$ POST /api/partner/events/evt_r3jvvy7n/purchases (0001) → {"error":"event_not_available"}  HTTP 404
$ GET /org/events/evt_r3jvvy7n | txt → "Status cancelado … Cancelamento: Evento cancelado em 01/12/2026 11:24 · Check-in: Evento cancelado"
   formulários na página: só o de logout ; grep -c edit-capacity → 0  (sem formulário de edição/publicação)
$ POST /org/events/evt_r3jvvy7n (edição, capacity=10) → 409 "Evento cancelado não pode ser editado"
$ POST /org/events/evt_r3jvvy7n/publish → 409 ; o evento continua "Status cancelado", com o nome original e Lotação 5
```

## Passo 14 — 45 s depois de T5: resposta tardia ignorada, check-in e painel de E3: PASS

```
[11:25:24, T5+45 s] GET /api/partner/tickets/tkt_ht6i84eaqd → {…,"status":"cancelled","checkedIn":false}
                    GET /api/partner/tickets/tkt_y33dteual8 → {…,"status":"refunded","checkedIn":false}
$ scripts/psql.sh "select t.id,t.status,pa.outcome,pa.respond_at,pa.processed_at from tickets t left join payment_attempts pa …"
tkt_ht6i84eaqd|cancelled|approved|2026-12-01 14:25:18.117631+00|2026-12-01 14:25:18.208725+00
tkt_y33dteual8|refunded |approved|2026-12-01 14:24:42.937708+00|2026-12-01 14:24:43.128506+00
   (a resposta "aprovado" de T5 foi processada 39 s após a compra e não mudou o status)
$ GET /org/events/evt_r3jvvy7n → data-testid="checkin-cancelled">Evento cancelado (no lugar do campo; checkin-code ausente)
$ POST /org/events/evt_r3jvvy7n/checkin code=QLARALZC → data-testid="checkin-result">Evento cancelado  HTTP 200
Painel E3: panel-confirmed">0 panel-pending">0 panel-checkins">0 panel-available">0 panel-revenue">R$ 0,00 panel-refunded">1
```

## Passo 15 — 30 compras simultâneas em E4 e E5 (comando literal do brief): PASS

```
$ seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST "$API/api/partner/events/$E4/purchases" \
  -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
  -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
E4=evt_6bxg4jsk (lotação 5, R$ 10,00, publicado)    [11:25:29]
   5 202
  25 409
E5=evt_lyfqgazt (lotação 5, R$ 10,00, publicado)    [11:25:30]
   5 202
  25 409
[primeira leitura, E4+6 s / E5+5 s]
  E4: panel-confirmed">5 panel-pending">0 panel-available">0 (checkins 0, revenue R$ 50,00, refunded 0)
  E5: panel-confirmed">5 panel-pending">0 panel-available">0 (checkins 0, revenue R$ 50,00, refunded 0)
$ scripts/psql.sh "select event_id,status,count(*) from tickets where event_id in (E4,E5) group by 1,2"
evt_6bxg4jsk|confirmed|5
evt_lyfqgazt|confirmed|5
```

## Passo 16 — Erros da API: PASS

```
== sem cabeçalho X-Api-Key
GET  /api/partner/events                         → {"error":"unauthorized"} HTTP 401
POST /api/partner/events/evt_xvbtgmrs/purchases  → {"error":"unauthorized"} HTTP 401
GET  /api/partner/tickets/tkt_s5larkc7lm         → {"error":"unauthorized"} HTTP 401
== X-Api-Key: chave-errada
(as mesmas três rotas)                           → {"error":"unauthorized"} HTTP 401 (×3)
POST …/purchases {"buyerEmail":"x@example.com","cardNumber":"123"} → {"error":"invalid_request"} HTTP 422
GET /api/partner/tickets/tkt_naoexiste           → {"error":"ticket_not_found"} HTTP 404
-- extras (ordem de erros do contrato fixo)
e-mail "nope" → 422 invalid_request ; sem cardNumber → 422 invalid_request
cartão "123" em evento inexistente → 422 invalid_request (corpo antes do evento)
evento inexistente → 404 event_not_available ; evento em rascunho → 404 event_not_available
sem chave + corpo inválido → 401 unauthorized (chave antes do corpo)
```
Verificações extras da integração entre canais: o check-in de `P9M47R4Z` (T3, comprado pela API) em E1 deu "Entrada liberada" e a API passou a mostrar `checkedIn:true`. O ingresso da vitrine (`tkt_wleq0zel7f`) aparece na API com o mesmo código `DX56GS3Y` e `checkedIn:true`. Na vitrine, o cartão "123" respondeu 422 "Número do cartão inválido".

### Conferência complementar: `npm run flow`
```
$ npm run flow
Fluxo do avaliador (passos 2–16) — WEB=http://localhost:3333 API=http://localhost:3333 execução mx4shzunizc5
…
[passo 15] E4: 30 compras simultâneas → exatamente 5×202 e 25×409 ... PASS
[passo 15] E5: 30 compras simultâneas → exatamente 5×202 e 25×409 ... PASS
…
RESULTADO: PASS — 111 verificações, 0 falhas (109 s)       (exit 0)
```

## Passo 17 — Gates, derrubar e subir de novo: PASS

```
$ npm run gates
gates: projeto compose catraca-gates-e4af2f0b
> tsc -p tsconfig.json --noEmit
> vitest run
 Test Files  20 passed (20)
      Tests  326 passed (326)
gates: OK                                   (exit 0, 35 s; nenhum container catraca-gates-* sobrou depois)
$ npm run down
 Container catraca-app-1 Removed · Container catraca-db-1 Removed · Network catraca_default Removed   (exit 0)
$ curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://localhost:3333/   → 000 (curl exit 7: conexão recusada)
$ lsof -nP -iTCP:3333 -sTCP:LISTEN                                             → (nada)
$ docker ps   → só cropwise-pgadmin4, postgres-cropwise-api, redis-cropwise-api (nenhum container catraca)
$ docker ps -a | grep catraca → (nada) ; docker network ls | grep catraca → (nada) ; volume catraca_pgdata mantido (documentado)
$ npm run up
Catraca no ar: http://localhost:3333        (exit 0)
  logs do app: "migrações: nada novo" / "seed: 0 conta(s) criada(s)"
$ login organizador.a → 303 /org ; organizador.b → 303 /org ; participante → 303 / ; senha errada → 401
$ npm run seed → "seed ok: 0 conta(s) criada(s), 3 já existia(m)" (exit 0)
$ npm run down -- --volumes → Volume catraca_pgdata Removed, Network catraca_default Removed
  (depois: nenhum container, volume ou rede catraca*; porta 3333 → 000)
```

## Passo 18 — Artefatos: PASS

**PRD (`docs/prd.md`)**
- O PRD tem 7 features (F01–F07) com ID e as colunas "Provê" e "Consome" (§5).
- O grafo mermaid (§6) tem 16 arestas, e a tabela de arestas E01–E16 é idêntica ao grafo (conferido com `diff`).
- Cada aresta tem pelo menos um critério cross-feature (CF-01 a CF-20, mais CF-21 de integração). Um script Python conferiu que a coluna "Aresta" de cada CF bate com a aresta que ele deve comprovar: 20/20.
- Waves (§7): W1–W6. A W5 (F05, F06) é paralela.
- Fora de escopo: §11.
- Citações de regras nos critérios (§8 e §9, contadas com grep nas linhas de critério): R01 2, R02 7, R03 5, R04 4, R05 9, R06 3, R07 5, R08 6, R09 5, R10 5, R11 8, R12 5, R13 5. Todas as regras têm pelo menos uma citação.

**Features (`docs/features/F0x-*/`)**
- Todas as 7 pastas têm `spec.md`, `plan.md`, `contract.md` (com "Pré-requisitos de ambiente", itens C-Fxx-nn e "Mapeamento critério → itens") e `reports/`.
- Cruzamento de IDs entre o PRD (36 critérios Fxx-ACnn e 21 CF) e as seções de mapeamento dos contratos:
  - F01 6/6 critérios mapeados, F02 3/3, F03 6/6, F04 8/8, F05 6/6, F06 4/4, F07 3/3.
  - Nenhum item citado no mapeamento deixa de estar definido no contrato.
  - Cada CF aparece no mapeamento de um contrato: CF-01 em F02; CF-02 e CF-03 em F03; CF-04 a CF-08 em F04; CF-09 a CF-12 em F05; CF-13 a CF-15 em F06; CF-16 a CF-21 em F07. Nenhum CF ficou sem contrato.

**Relatórios**
- Os 8 relatórios têm Data, Commit avaliado, Ferramenta, Modelo e Veredito geral, e uma seção por item do contrato com veredito e blocos de evidência (de 18 a 32 blocos por relatório). Todos os SHAs avaliados existem no repositório (`git cat-file -t` → commit).
- O mais recente de cada feature aprova todos os itens:
  - F01 0959: 8/8
  - F02 1010: 10/10 (o de 1007 ficou inconclusivo em C-F02-10, porque `npm run gates` não pôde ser executado, e foi substituído por uma avaliação nova)
  - F03 1022: 12/12
  - F04 1041: 15/15
  - F05 1053: 13/13
  - F06 1054: 12/12
  - F07 1119: 12/12
- Cada relatório aparece em um único commit:
```
$ git log --format="%h %ad" --date=iso -- <relatório>
F01/2026-12-01-0959  ee3c9fb 2026-12-01 09:59:57 -0300
F02/2026-12-01-1007  6a2477f 2026-12-01 10:08:14 -0300
F02/2026-12-01-1010  5cf1bc6 2026-12-01 10:11:01 -0300
F03/2026-12-01-1022  52157d2 2026-12-01 10:23:26 -0300
F04/2026-12-01-1041  7c3f4c7 2026-12-01 10:42:48 -0300
F05/2026-12-01-1053  2d45acf 2026-12-01 10:54:36 -0300
F06/2026-12-01-1054  a8c99a8 2026-12-01 10:55:26 -0300
F07/2026-12-01-1119  ca67422 2026-12-01 11:21:01 -0300
```

**`project-state.json`**
- F01 a F07 estão com `status: "done"`.
- Cada `latestReport` existe e é o relatório mais recente da pasta, inclusive na F02, onde aponta para o de 1010.
- `finalFlow` está `pending`, o esperado antes deste relatório.

**`AGENTS.md` / `CLAUDE.md`**
- O `AGENTS.md` traz `npm run up`, `npm run down` e `npm run gates` na tabela de comandos, uma seção "Regras do projeto" e um "Mapa dos artefatos".
- O `CLAUDE.md` diz "As instruções deste projeto estão em AGENTS.md" e importa `@AGENTS.md`.

**Wave paralela (W5)**
- `gh api repos/rferreira-z/catraca/pulls/{5,6}` confirma os dois PRs:
  - #5 "F05: API de parceiros (W5 paralela)": merged=true em 2026-12-01T13:54:41Z, `feat/F05-api-parceiros` → main
  - #6 "F06: Check-in e painel (W5 paralela)": merged=true em 2026-12-01T13:56:19Z, `feat/F06-checkin-painel` → main
- Os dois estão listados no README. A lista de commits também está acessível pela API pública sem autenticação (`curl https://api.github.com/repos/rferreira-z/catraca/pulls/5/commits`).
```
PR #5 commits (data de autor, UTC): 997f796 13:44:32 (primeiro) … 72980e2 13:49:02 … 30cec43 13:54:36 (último)
PR #6 commits (data de autor, UTC): d0872d6 13:45:16 (primeiro) … 7298698 13:49:02 … ea00d92 13:55:39 (último)
primeiro #5 (13:44:32) < último #6 (13:55:39)  ✔
primeiro #6 (13:45:16) < último #5 (13:54:36)  ✔
(Mesmo considerando só os commits de código: 13:44:32 < 13:49:02 e 13:45:16 < 13:49:02.)
```
Os PRs #1–#4 e #7 também estão mergeados.

**README.md**
- O README tem todas as seções do "Entregável":
  - "Como rodar": pré-requisitos e os comandos up/down/gates.
  - "Endereços": `$WEB` e `$API`.
  - "Credenciais": organizadores A e B, participante e chave de parceiro.
  - "Mapa dos artefatos": PRD, pasta de cada feature, estado, AGENTS.md e links dos PRs #5/#6.
  - "Decisões": stack, R07 sob concorrência, gateway assíncrono e isolamento da avaliação.
- O repositório é público (`"private": false`) e tudo está na `main`.

---

## Observações (não são falhas)
- No SHA avaliado, o README e o mapa de artefatos apontam para `docs/fluxo-final/`, que ainda não existia. Esta pasta passa a existir com este relatório.
- A pausa de 1 s entre as leituras fez algumas primeiras leituras caírem um pouco depois do alvo (passo 15: E4+6 s). Mesmo assim, todas ficaram dentro dos limites do brief: até 5 s para confirmação e até 10 s para o cancelamento e o painel.

## Veredito geral: **APROVADO**
Os passos 1 a 17 passaram na execução manual contra a `main` (`4ca622e`) a partir de um clone limpo, com a configuração padrão e os tempos reais do gateway. O `npm run flow` complementar teve 111/111 verificações aprovadas. O passo 18 conferiu os artefatos contra os critérios de Especificação, Avaliação e estado e Paralelismo e entrega, e todos atendem.
