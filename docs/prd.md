# PRD — Catraca MVP

Fonte: brief da fundadora (`docs/desafio.txt`, seção "Comportamento esperado"). Decisões técnicas
transversais: `docs/arquitetura.md`.

## 1. Problema e objetivo

A Catraca vende ingressos para eventos pequenos (shows em bar, workshops, meetups). A primeira
tentativa de MVP entregou features que funcionavam sozinhas e quebravam juntas: evento cancelado
deixava gente entrar, o painel somava estorno como receita e um show de 100 lugares vendeu 112.

Objetivo: entregar o MVP que cumpre as regras R01–R13 **quando as features se encontram**, subindo
com um único comando, com cada feature aprovada por avaliador independente.

## 2. Personas

| Persona | Como entra | O que faz |
|---|---|---|
| Visitante | sem login | vê a vitrine |
| Participante | cria conta (nome, e-mail, senha) | entra, sai, compra, vê "Meus ingressos" |
| Organizador | conta da seed | cria, edita, publica, cancela os próprios eventos; check-in; painel |
| Parceiro | `X-Api-Key` | lista eventos, compra, consulta ingresso pela API |

## 3. Status do ingresso

| Rótulo | Valor API | Quando |
|---|---|---|
| pendente | `pending` | compra criada, aguardando gateway |
| confirmado | `confirmed` | gateway aprovou |
| recusado | `declined` | gateway recusou |
| cancelado | `cancelled` | estava pendente quando o evento foi cancelado |
| estornado | `refunded` | estava confirmado quando o evento foi cancelado |

Check-in não é status: é o campo `checkedIn` (coluna `checked_in_at`).

## 4. Regras (resumo; texto integral no brief)

R01 dados e validação do evento (data futura ao criar e editar) · R02 rascunho → publicado; só
publicado e não cancelado aparece e vende · R03 lotação ≥ ocupadas; preço novo só para compras
novas · R04 página de gestão com URL própria · R05 ocupadas = pendentes + confirmados; disponíveis =
lotação − ocupadas (0 se cancelado) · R06 compra de 1 ingresso, nasce pendente, ocupa vaga, responde
sem esperar o gateway · R07 sem vaga → recusa ("Ingressos esgotados" / `sold_out`), nunca passa da
lotação, nem sob concorrência · R08 aprovado → confirmado; recusado → recusado e libera vaga · R09
código único; "Meus ingressos" com evento, status, código · R10 mensagens do check-in em ordem · R11
cancelamento irreversível, transições em ≤ 10 s, resposta tardia do gateway não muda nada · R12
painel · R13 isolamento da área do organizador.

## 5. Features

| ID | Feature | Provê | Consome |
|---|---|---|---|
| **F01** | Plataforma e harness | P1.1 comandos `npm run up/down/gates/seed` + `scripts/psql.sh`; P1.2 schema completo e migrações automáticas; P1.3 seed idempotente (organizador A, organizador B, participante); P1.4 `buildApp()`, layout HTML `renderPage()`, `/health`; P1.5 `config` (chave de parceiro, escala do gateway, sem chave de pagamento); P1.6 infraestrutura de testes (`createTestApp`, `resetDb`) | — |
| **F02** | Contas e acesso | P2.1 `/signup`, `/login`, `/logout`; P2.2 sessão (`request.user`); P2.3 guardas `requireOrganizer`/`requireParticipant`; P2.4 navbar por papel | F01: P1.2, P1.3, P1.4 |
| **F03** | Eventos do organizador | P3.1 área `/org` com lista própria; P3.2 criar/editar/publicar com R01–R03; P3.3 página de gestão `/org/events/:id` com registro de seções; P3.4 repositório de eventos (`findPublicEvents`, `getEventForOrganizer`, `lockEvent`); P3.5 `getSeatSummary` (R05) | F01: P1.2, P1.4; F02: P2.2, P2.3 |
| **F04** | Vitrine e compra | P4.1 vitrine `/` e `/events/:id`; P4.2 serviço `purchaseTicket` atômico (R05–R07); P4.3 gateway simulado + worker (R08); P4.4 códigos únicos (R09); P4.5 "Meus ingressos"; P4.6 `getTicketById` e rótulos de status | F01: P1.2, P1.5; F02: P2.2, P2.3; F03: P3.4, P3.5 |
| **F05** | API de parceiros | P5.1 `GET /api/partner/events`; P5.2 `POST /api/partner/events/:id/purchases`; P5.3 `GET /api/partner/tickets/:id`; P5.4 autenticação `X-Api-Key` | F01: P1.5; F03: P3.4, P3.5; F04: P4.2, P4.6 |
| **F06** | Check-in e painel | P6.1 check-in na página de gestão (R10); P6.2 painel do evento (R12); P6.3 serviços `checkIn` e `getEventDashboard` | F02: P2.3; F03: P3.3, P3.4, P3.5; F04: P4.2, P4.4 |
| **F07** | Cancelamento | P7.1 `POST /org/events/:id/cancel`; P7.2 serviço `cancelEvent` (transições atômicas); P7.3 página de gestão somente leitura após cancelamento | F03: P3.2, P3.3, P3.4; F04: P4.1, P4.2, P4.3; F05: P5.1, P5.2, P5.3; F06: P6.1, P6.2 |

## 6. Grafo de dependências

```mermaid
graph LR
  F01 --> F02
  F01 --> F03
  F02 --> F03
  F01 --> F04
  F02 --> F04
  F03 --> F04
  F01 --> F05
  F03 --> F05
  F04 --> F05
  F02 --> F06
  F03 --> F06
  F04 --> F06
  F03 --> F07
  F04 --> F07
  F05 --> F07
  F06 --> F07
```

Arestas (provedor → consumidor) e o critério cross-feature que as comprova:

| Aresta | Critérios |
|---|---|
| E01 F01 → F02 | CF-01 |
| E02 F01 → F03 | CF-02 |
| E03 F02 → F03 | CF-03 |
| E04 F01 → F04 | CF-04 |
| E05 F02 → F04 | CF-05 |
| E06 F03 → F04 | CF-06, CF-07, CF-08 |
| E07 F01 → F05 | CF-09 |
| E08 F03 → F05 | CF-10 |
| E09 F04 → F05 | CF-11, CF-12 |
| E10 F02 → F06 | CF-13 |
| E11 F03 → F06 | CF-14 |
| E12 F04 → F06 | CF-15 |
| E13 F03 → F07 | CF-16 |
| E14 F04 → F07 | CF-17, CF-18 |
| E15 F05 → F07 | CF-19 |
| E16 F06 → F07 | CF-20 |

## 7. Waves

| Wave | Features | Execução |
|---|---|---|
| W1 | F01 | sequencial |
| W2 | F02 | sequencial |
| W3 | F03 | sequencial |
| W4 | F04 | sequencial |
| **W5** | **F05, F06** | **paralela**: duas branches em worktrees, implementadas ao mesmo tempo, integradas por PR |
| W6 | F07 | sequencial (consome tudo; é onde as features se encontram) |

F05 e F06 só dependem de W1–W4 e não uma da outra: ambas consomem o serviço de vendas (F04) e o
repositório de eventos (F03). O ponto de conflito previsto é `app.ts` (registro de plugins) e
`test/helpers.ts`.

## 8. Critérios de aceite por feature

### F01 — Plataforma e harness
- **F01-AC01** Em clone limpo, `npm run up` deixa `$WEB/health` respondendo `200` e a seed carregada (3 contas: 2 organizadores, 1 participante), sem outro passo.
- **F01-AC02** `npm run down` encerra tudo que a subida iniciou: a porta 3333 não responde e nenhum container do projeto fica rodando.
- **F01-AC03** Subir de novo após derrubar funciona sem erro, inclusive a seed (continua com exatamente 3 contas da seed, sem duplicar).
- **F01-AC04** `npm run gates` roda typecheck e testes automatizados em ambiente efêmero e sai com 0.
- **F01-AC05** O produto sobe sem nenhuma chave de pagamento nem arquivo `.env`; o modo padrão usa o gateway simulado com `GATEWAY_DELAY_SCALE=1`.
- **F01-AC06** `AGENTS.md` na raiz traz os comandos de subir, derrubar e gates, as regras do projeto e o mapa dos artefatos; `CLAUDE.md` aponta para ele.

### F02 — Contas e acesso
- **F02-AC01** Visitante cria conta de participante com nome, e-mail e senha e fica logado; e-mail duplicado e campos inválidos são rejeitados.
- **F02-AC02** Login com credenciais corretas abre sessão; senha errada é rejeitada; logout encerra a sessão.
- **F02-AC03** Visitante e participante não acessam a área de organizador (`/org`): visitante é mandado ao login, participante recebe 403 (R13).

### F03 — Eventos do organizador
- **F03-AC01** Organizador cria evento com nome, data/hora, local, lotação e preço; o evento nasce rascunho e ganha página de gestão com URL própria `/org/events/:id` (R01, R02, R04).
- **F03-AC02** Data de início no passado é rejeitada ao criar e ao editar; lotação < 1 e preço ≤ 0 são rejeitados (R01).
- **F03-AC03** Publicar muda rascunho para publicado; `findPublicEvents` devolve só publicados não cancelados (R02).
- **F03-AC04** Reduzir a lotação abaixo das vagas ocupadas é rejeitado; aumentar é aceito (R03, R05).
- **F03-AC05** Mudar o preço não altera o `price_cents` de ingressos já existentes (R03).
- **F03-AC06** Organizador B não vê eventos de A na lista `/org`, e `GET /org/events/:id` de evento de A responde 404 sem nenhum dado dele; o mesmo vale para os POSTs de edição/publicação (R13).

### F04 — Vitrine e compra
- **F04-AC01** A vitrine `/` (sem login) lista só eventos publicados e não cancelados; rascunho dá 404 em `/events/:id` (R02).
- **F04-AC02** Participante compra com cartão final 0001: a resposta chega sem esperar o gateway, o ingresso nasce pendente e fica confirmado em até 5 s; "Meus ingressos" mostra evento, status e código (R06, R08, R09).
- **F04-AC03** Cartão final 0002 (e qualquer final fora da tabela) termina recusado e a vaga é liberada (R05, R08).
- **F04-AC04** Ingresso pendente ocupa vaga: com a lotação toda ocupada por pendentes, a página do evento mostra "Ingressos esgotados" e uma tentativa de compra é respondida com "Ingressos esgotados" (R05, R06, R07).
- **F04-AC05** Cartão sem 16 dígitos é rejeitado sem criar ingresso.
- **F04-AC06** 30 compras simultâneas em evento de lotação 5 resultam em exatamente 5 ingressos; o teste automatizado repete a rajada em vários eventos novos (R07).
- **F04-AC07** Cada ingresso tem código único de 8 caracteres (R09).
- **F04-AC08** O gateway simulado segue a tabela do brief (finais 0001–0004 e demais, faixas de 2–5 s e 30–40 s) no modo padrão (R08).

### F05 — API de parceiros
- **F05-AC01** Sem `X-Api-Key` ou com chave errada, as três rotas respondem 401 `{"error":"unauthorized"}`.
- **F05-AC02** `GET /api/partner/events` devolve só publicados e não cancelados, com `id`, `name`, `startsAt`, `priceCents`, `availableSeats` (R02, R05).
- **F05-AC03** Compra válida responde 202 `{ticketId, code, status:"pending"}` sem esperar o gateway (R06).
- **F05-AC04** Erros da compra na ordem: 422 `invalid_request` (campo faltando, e-mail mal formado, cartão sem 16 dígitos) → 404 `event_not_available` (inexistente, rascunho, cancelado) → 409 `sold_out` (R07).
- **F05-AC05** `GET /api/partner/tickets/:id` devolve `{ticketId, code, eventId, status, checkedIn}`; inexistente → 404 `ticket_not_found`.
- **F05-AC06** Em duas rodadas, cada uma em evento novo de lotação 5, 30 compras simultâneas resultam em exatamente 5 × 202 e 25 × 409 (R07).

### F06 — Check-in e painel
- **F06-AC01** O check-in exibe a primeira situação verdadeira, em ordem: "Ingresso inválido para este evento" → "Evento cancelado" → "Ingresso não confirmado" → "Ingresso já utilizado" → "Entrada liberada" (R10).
- **F06-AC02** "Entrada liberada" registra o check-in; repetir o código resulta em "Ingresso já utilizado" (R10).
- **F06-AC03** O painel mostra Confirmados (inclui check-in), Pendentes, Check-ins, Vagas disponíveis (R05), Receita (soma de `price_cents` dos confirmados) e Estornados, conforme R12.
- **F06-AC04** Só o dono do evento faz check-in e vê o painel; `POST /org/events/:id/checkin` de outro organizador responde 404 sem dados (R13).

### F07 — Cancelamento
- **F07-AC01** Só evento publicado pode ser cancelado; o cancelamento é irreversível: editar, publicar ou cancelar de novo é rejeitado (R11).
- **F07-AC02** Ao cancelar, confirmados viram estornados e pendentes viram cancelados em até 10 s (R11).
- **F07-AC03** Em evento cancelado as vagas disponíveis são 0 (R05).

## 9. Critérios cross-feature

| ID | Aresta | Critério |
|---|---|---|
| **CF-01** | F01 → F02 | As três contas criadas pela seed (F01) entram por `/login` (F02) com as credenciais do README; organizador vai para `/org`, participante para `/`. Após `down` + `up` as mesmas credenciais continuam funcionando. |
| **CF-02** | F01 → F03 | Evento criado na área do organizador persiste no schema do F01 e continua lá depois de `npm run down` + `npm run up` (R04: mesma URL de gestão). |
| **CF-03** | F02 → F03 | Os guardas e a sessão do F02 protegem todas as rotas de F03: visitante é mandado ao login e participante recebe 403 em `/org/events/new` e na página de gestão; o organizador logado só vê os próprios eventos (R13). |
| **CF-04** | F01 → F04 | Com a configuração padrão do F01 (sem `.env`, sem chave de pagamento), uma compra com final 0001 confirma em 2–5 s e uma com final 0003 continua pendente após 25 s (R08). |
| **CF-05** | F02 → F04 | Só participante logado compra: visitante vê "Entre para comprar" e `POST /events/:id/purchase` o manda ao login; "Meus ingressos" mostra só os ingressos do participante da sessão (R09). |
| **CF-06** | F03 → F04 | Evento criado em F03 só aparece na vitrine depois de publicado; rascunho não aparece nem vende (R02). |
| **CF-07** | F03 → F04 | Mudança de preço em F03 vale só para compras feitas depois: ingresso comprado antes mantém o preço antigo em `price_cents`, o novo usa o preço novo (R03). |
| **CF-08** | F03 ↔ F04 | Ingressos vendidos por F04 contam nas vagas ocupadas de F03: depois de 2 compras num evento de lotação 2, reduzir a lotação para 1 é rejeitado e aumentar para 3 é aceito e reabre a venda (R03, R05). |
| **CF-09** | F01 → F05 | A chave de parceiro padrão do F01 (documentada no README) autentica as três rotas sem configuração extra. |
| **CF-10** | F03 → F05 | Rascunho criado em F03 não aparece na listagem da API e a compra nele responde 404 `event_not_available`; publicado aparece com `priceCents` do preço vigente (R02). |
| **CF-11** | F04 → F05 | Compras pela API usam o mesmo serviço de vendas: compra pendente pela API ocupa vaga (a vitrine mostra "Ingressos esgotados" quando a API esgota) e o gateway confirma/recusa ingressos da API como os da vitrine (R05, R07, R08). |
| **CF-12** | F04 → F05 | Ingresso comprado na vitrine pode ser consultado em `GET /api/partner/tickets/:id` com o mesmo `code` e `status` mostrados em "Meus ingressos" (R09). |
| **CF-13** | F02 → F06 | Visitante e participante não fazem check-in: `POST /org/events/:id/checkin` manda o visitante ao login e dá 403 ao participante (R13). |
| **CF-14** | F03 → F06 | O painel aparece na página de gestão de F03 e reflete edições de F03: depois de aumentar a lotação, "Vagas disponíveis" acompanha; depois de mudar o preço, "Receita" soma cada ingresso pelo preço da sua compra (R03, R04, R12). |
| **CF-15** | F04 → F06 | Ingressos vendidos por F04 chegam ao check-in e ao painel: código de ingresso confirmado → "Entrada liberada"; pendente/recusado → "Ingresso não confirmado"; código de outro evento → "Ingresso inválido para este evento"; Confirmados/Pendentes/Check-ins/Receita batem com os ingressos (R09, R10, R12). |
| **CF-16** | F03 → F07 | Depois de cancelado, a página de gestão de F03 não permite editar nem publicar o evento (sem formulário e POSTs rejeitados) e o status aparece como cancelado (R04, R11). |
| **CF-17** | F04 → F07 | Evento cancelado sai da vitrine, `/events/:id` responde 404, a compra pela vitrine é rejeitada e "Meus ingressos" mostra os rótulos "estornado"/"cancelado" (R02, R11). |
| **CF-18** | F04 → F07 | Resposta do gateway que chega depois do cancelamento não muda o status: ingresso pendente com cartão 0003 cancelado continua `cancelled` depois da resposta aprovada; com 0004 idem (R08, R11). |
| **CF-19** | F05 → F07 | Evento cancelado sai da listagem da API, a compra pela API responde 404 `event_not_available` e `GET /api/partner/tickets/:id` mostra `refunded`/`cancelled` (R11). |
| **CF-20** | F06 → F07 | Em evento cancelado o check-in de um código do evento resulta em "Evento cancelado" (ou a mensagem substitui o campo) e o painel mostra Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita R$ 0,00 e Estornados = nº de confirmados antes do cancelamento (R10, R11, R12). |
| **CF-21** | F05 + F06 → F07 (integração) | Compras pela API contam na lotação, no painel, no check-in e no cancelamento exatamente como as da vitrine (R05, R10, R11, R12). |

## 10. Rastreabilidade das regras

| Regra | Critérios |
|---|---|
| R01 | F03-AC01, F03-AC02 |
| R02 | F03-AC01, F03-AC03, F04-AC01, F05-AC02, CF-06, CF-10, CF-17 |
| R03 | F03-AC04, F03-AC05, CF-07, CF-08, CF-14 |
| R04 | F03-AC01, CF-02, CF-14, CF-16 |
| R05 | F03-AC04, F04-AC03, F04-AC04, F05-AC02, F07-AC03, CF-08, CF-11, CF-21 |
| R06 | F04-AC02, F04-AC04, F05-AC03 |
| R07 | F04-AC04, F04-AC06, F05-AC04, F05-AC06, CF-11 |
| R08 | F04-AC02, F04-AC03, F04-AC08, CF-04, CF-11, CF-18 |
| R09 | F04-AC02, F04-AC07, CF-05, CF-12, CF-15 |
| R10 | F06-AC01, F06-AC02, CF-15, CF-20, CF-21 |
| R11 | F07-AC01, F07-AC02, CF-16, CF-17, CF-18, CF-19, CF-20, CF-21 |
| R12 | F06-AC03, CF-14, CF-15, CF-20, CF-21 |
| R13 | F02-AC03, F03-AC06, F06-AC04, CF-03, CF-13 |

## 11. Fora de escopo

- Deploy e qualquer ambiente além do local; HTTPS.
- Gateway de pagamento real, e-mail e notificações (o gateway é simulado; não existe chave de pagamento).
- App mobile e qualidade visual (HTML mínimo, sem CSS elaborado).
- Cadastro de organizador pelo produto (só seed); recuperação de senha; edição de perfil.
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso pelo participante.
- Atualização em tempo real (recarregar a página basta).
- Fuso horário configurável (usamos `-03:00`); proteção CSRF e rate limiting.
- Despublicar evento (rascunho → publicado é só de ida; a saída é cancelar).

## 12. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| Overbooking sob concorrência (R07) | lock da linha do evento em toda transição (arquitetura §4) + teste de rajada repetido nos gates + `scripts/burst.sh` |
| Gateway tardio "ressuscitar" ingresso cancelado (R11) | worker só atualiza `WHERE status='pending'` sob o mesmo lock |
| Painel somar estorno como receita (R12) | receita = soma de `price_cents` apenas de `confirmed` |
| Features prontas sozinhas e quebradas juntas | critérios CF no contrato + fluxo do avaliador (`scripts/evaluator-flow.mjs`) rodado na main no fim |
