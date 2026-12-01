# Arquitetura e convenções compartilhadas

Este documento é a **spec transversal** do MVP Catraca. Todas as specs de feature
(`docs/features/Fxx-*/spec.md`) assumem o que está aqui. Mudar algo deste arquivo
é mudar o contrato entre features: só o orquestrador faz isso, e registra no PR.

## 1. Stack

| Camada | Escolha | Motivo |
|---|---|---|
| Runtime | Node.js 22 LTS (TypeScript 5, `module: NodeNext`) | Única linguagem no host do avaliador; roda também em container |
| HTTP | Fastify 5 + `@fastify/formbody` + `@fastify/cookie` | Leve, `app.inject()` para testes sem porta |
| Views | HTML renderizado no servidor (template strings + `escapeHtml`) | Zero build de front; nenhum critério avalia design |
| Banco | PostgreSQL 16 (container) via `pg` | Transações e `SELECT … FOR UPDATE` para R07/R11 |
| Senhas | `bcryptjs` | JS puro, sem build nativo |
| Testes | Vitest (`fileParallelism: false`) contra Postgres real | Testa concorrência de verdade |
| Infra | Docker Compose (`db`, `app`) | `npm run up` a partir de clone limpo |

## 2. Layout do repositório

```
AGENTS.md  CLAUDE.md  README.md  project-state.json  package.json (scripts raiz)
docker-compose.yml           # produto: db + app
docker-compose.gates.yml     # gates: db efêmero + container de testes
scripts/                     # up.sh down.sh gates.sh seed.sh psql.sh burst.sh evaluator-flow.mjs
app/
  Dockerfile                 # alvos: build, test, runtime
  package.json tsconfig.json vitest.config.ts
  src/
    server.ts                # entrypoint: migra, roda seed, sobe HTTP e worker do gateway
    app.ts                   # buildApp(deps) -> FastifyInstance (registra módulos)
    config.ts                # lê env (ver §6)
    db/pool.ts db/migrate.ts db/tx.ts db/migrations/NNN_*.sql
    seed.ts                  # seed idempotente (também executável isolado)
    lib/                     # html.ts (layout/escape), ids.ts, money.ts, dates.ts, validation.ts
    modules/
      auth/                  # F02
      events/                # F03 (inclui seats.ts e management.ts)
      sales/                 # F04 (serviço de compra, gateway, worker, códigos)
      storefront/            # F04 (vitrine, página do evento, meus ingressos)
      partner/               # F05
      checkin/               # F06 (check-in + painel)
      cancellation/          # F07
  test/
    helpers.ts               # createTestApp(), resetDb(), login helpers, fábricas
    *.test.ts
docs/
  desafio.txt  prd.md  arquitetura.md
  features/Fxx-slug/{spec.md,plan.md,contract.md,reports/AAAA-MM-DD-HHMM-avaliacao.md}
```

Cada módulo expõe `routes.ts` (plugin Fastify) e um ou mais serviços. `app.ts` registra
os plugins na ordem: auth → events → storefront → partner → checkin → cancellation.

## 3. Modelo de dados (criado por F01 em `001_schema.sql`)

```sql
users(id text pk, name text not null, email text not null unique /* sempre minúsculo */,
      password_hash text not null, role text not null check (role in ('participant','organizer')),
      created_at timestamptz default now())
sessions(id text pk, user_id text not null references users, created_at timestamptz default now(),
         expires_at timestamptz not null)
events(id text pk /* evt_xxxxxxxx */, organizer_id text not null references users,
       name text not null, starts_at timestamptz not null, venue text not null,
       capacity int not null check (capacity >= 1), price_cents int not null check (price_cents > 0),
       status text not null default 'draft' check (status in ('draft','published','cancelled')),
       created_at, updated_at, published_at timestamptz null, cancelled_at timestamptz null)
tickets(id text pk /* tkt_xxxxxxxxxx */, event_id text not null references events,
        code text not null unique /* 8 chars [A-HJ-NP-Z2-9] */,
        status text not null check (status in ('pending','confirmed','declined','cancelled','refunded')),
        price_cents int not null /* preço vigente na compra (R03/R12) */,
        channel text not null check (channel in ('storefront','partner')),
        buyer_user_id text null references users, buyer_email text not null,
        card_last4 text not null, checked_in_at timestamptz null,
        created_at timestamptz default now(), updated_at timestamptz default now())
payment_attempts(ticket_id text pk references tickets, outcome text not null check (outcome in ('approved','declined')),
                 respond_at timestamptz not null, processed_at timestamptz null)
index tickets(event_id, status); index payment_attempts(respond_at) where processed_at is null
```

Migrações: arquivos `app/src/db/migrations/NNN_descricao.sql`, aplicados em ordem na
subida (tabela `schema_migrations`, protegidos por `pg_advisory_lock`). Feature que precisar
de migração nova usa o próximo número livre **e o prefixo da feature** (`002_F05_xxx.sql`);
em conflito de numeração na integração, quem mergeia por último renumera.

## 4. Regras de concorrência (o coração de R07 e R11)

**Toda mudança de estado de ingresso de um evento serializa no lock da linha do evento.**

- `lockEvent(tx, eventId)` = `SELECT … FROM events WHERE id = $1 FOR UPDATE` (F03, `events/repo.ts`).
- Compra (F04): `BEGIN; lockEvent; valida status = 'published'; conta ocupadas
  (pending+confirmed); se ocupadas >= capacity → sold_out; INSERT ticket pending com
  price_cents = events.price_cents; INSERT payment_attempt; COMMIT`.
- Edição de lotação (F03): `BEGIN; lockEvent; capacity_nova >= ocupadas senão rejeita; UPDATE; COMMIT`.
- Resposta do gateway (worker F04): `BEGIN; lockEvent; UPDATE tickets SET status = $novo
  WHERE id = $t AND status = 'pending'; marca payment_attempt processado; COMMIT`.
  Se o ingresso não está mais `pending` (ex.: cancelado), a resposta é descartada (R11).
- Cancelamento (F07): `BEGIN; lockEvent; exige status = 'published'; UPDATE events SET status='cancelled';
  UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END
  WHERE event_id = $1 AND status IN ('pending','confirmed'); COMMIT` — transição imediata (≪ 10 s).

Nenhuma feature altera `tickets.status` fora dessas transações.

## 5. Gateway simulado (F04)

- O cartão é validado antes de criar o ingresso: exatamente 16 dígitos (`/^\d{16}$/`).
- Política pelo final do cartão: `0001` aprova em 2–5 s; `0002` recusa em 2–5 s; `0003` aprova
  em 30–40 s; `0004` recusa em 30–40 s; qualquer outro recusa em 2–5 s.
- Na compra, o gateway simulado sorteia o atraso dentro da faixa e grava em `payment_attempts`
  o desfecho e `respond_at = now() + atraso × GATEWAY_DELAY_SCALE`. A compra responde na hora.
- O worker (intervalo `GATEWAY_POLL_MS`, padrão 250 ms) busca tentativas vencidas e aplica a
  resposta com a transação da §4. Por ser persistido, sobrevive a reinício do container.
- `GATEWAY_DELAY_SCALE` padrão `1` (modo do avaliador). Os testes usam escala pequena ou chamam
  `processDueAttempts(now)` diretamente.

## 6. Configuração (env)

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` | `3000` (dentro do container) | HTTP |
| `DATABASE_URL` | `postgres://catraca:catraca@db:5432/catraca` | Postgres |
| `PARTNER_API_KEY` | `catraca-parceiro-dev-123` | chave da API de parceiros |
| `GATEWAY_DELAY_SCALE` | `1` | multiplica os atrasos do gateway |
| `GATEWAY_POLL_MS` | `250` | intervalo do worker |
| `SESSION_TTL_HOURS` | `24` | sessão |
| `CATRACA_PORT` (host) | `3333` | porta publicada pelo compose |
| `CATRACA_PROJECT` (host) | `catraca` | nome do projeto compose (permite ambientes paralelos) |

Nenhuma variável é obrigatória; não existe chave de pagamento.

## 7. Endereços

- `$WEB` = `$API` = `http://localhost:3333` (mesmo processo; a API fica sob `/api/partner`).
- Postgres **não** é publicado no host (evita conflito com 5432). Acesso: `scripts/psql.sh "SQL"`.

## 8. Contrato de interface web (rotas, campos e textos)

Textos entre aspas são **exatos** (o avaliador e o fluxo automatizado procuram por eles).
Elementos verificáveis recebem `data-testid`.

### Autenticação (F02)
| Rota | Detalhe |
|---|---|
| `GET /signup`, `POST /signup` | campos `name`, `email`, `password` (mín. 6). Sucesso: cria participante, loga, `303 → /`. Erro: `422` com mensagem no formulário. E-mail duplicado: "E-mail já cadastrado". |
| `GET /login`, `POST /login` | campos `email`, `password`. Sucesso: `303 → /org` (organizador) ou `/` (participante). Erro: `401` com "E-mail ou senha inválidos". |
| `POST /logout` | encerra sessão, `303 → /`. |
| Cookie | `sid` (httpOnly, SameSite=Lax), sessão na tabela `sessions`. |
| Guardas | `requireOrganizer`: visitante → `303 → /login`; participante → `403` "Acesso restrito a organizadores". `requireParticipant`: visitante → `303 → /login`; organizador → `403` "Acesso restrito a participantes". |
| Layout | Navbar: visitante vê "Entrar" e "Criar conta"; participante vê "Meus ingressos" e "Sair"; organizador vê "Meus eventos" e "Sair". |

### Organizador (F03, F06, F07) — tudo sob `requireOrganizer`
| Rota | Detalhe |
|---|---|
| `GET /org` | "Meus eventos": só eventos do organizador logado, cada um com link para `/org/events/:id`, status em rótulo (rascunho/publicado/cancelado). |
| `GET /org/events/new`, `POST /org/events` | campos `name`, `startsAt` (`datetime-local`, `AAAA-MM-DDTHH:MM`, interpretado em `-03:00`), `venue`, `capacity` (inteiro ≥ 1), `price` (reais: `100`, `100,00` ou `100.00`; > 0). Sucesso: `303 → /org/events/:id`. Erro: `422` com mensagens (data no passado: "A data de início precisa estar no futuro"). |
| `GET /org/events/:id` | **Página de gestão** (R04). Evento de outro organizador ou inexistente: `404` com "Evento não encontrado" e **nenhum** dado do evento. Mostra `data-testid="event-status"`, dados do evento, e as seções registradas por F03/F06/F07 nesta ordem: edição, publicação, cancelamento, check-in, painel. |
| `POST /org/events/:id` | edição (mesmos campos). Regras R01/R03. Lotação abaixo das ocupadas: `422` "A lotação não pode ser menor que as vagas ocupadas (N)". Evento cancelado: `409` "Evento cancelado não pode ser editado". |
| `POST /org/events/:id/publish` | rascunho → publicado. Cancelado: `409`. |
| `POST /org/events/:id/cancel` (F07) | publicado → cancelado. Outro status: `409`. |
| `POST /org/events/:id/checkin` (F06) | campo `code`. Re-renderiza a página de gestão com `data-testid="checkin-result"` contendo exatamente uma das mensagens de R10. |
| Painel (F06) | `data-testid="panel-confirmed"`, `panel-pending`, `panel-checkins`, `panel-available`, `panel-revenue` (formato `R$ 350,00`), `panel-refunded`; rótulos visíveis "Confirmados", "Pendentes", "Check-ins", "Vagas disponíveis", "Receita", "Estornados". |

As seções da página de gestão são compostas por um registro em `events/management.ts`:
`registerManagementSection({ order, render(ctx) })`, onde `ctx = { event, organizer, flash }`.
F06 e F07 registram as suas seções sem editar o HTML de F03.
Uma seção pode declarar `load(ctx): Promise<unknown>` (assíncrono, roda antes do render); o resultado fica em
`ctx.data[<id da seção>]`. `sendManagementPage` é assíncrono. (Extensão introduzida pela F06 para o painel.)

### Vitrine e participante (F04)
| Rota | Detalhe |
|---|---|
| `GET /` | Vitrine pública: eventos `published` (nunca `draft`/`cancelled`), com nome, data, local, preço e link `/events/:id` (`data-testid="event-card"`). |
| `GET /events/:id` | Evento à venda. Não publicado/cancelado/inexistente: `404`. Vagas disponíveis = 0: mostra "Ingressos esgotados" (`data-testid="sold-out"`) no lugar do formulário. Participante logado com vaga: formulário `POST /events/:id/purchase` com campo `cardNumber` e botão "Comprar". Visitante: link "Entre para comprar". |
| `POST /events/:id/purchase` | `requireParticipant`. Sucesso: `303 → /me/tickets`. Sem vaga: `409` com "Ingressos esgotados". Cartão inválido: `422` "Número do cartão inválido". Evento indisponível: `404`. |
| `GET /me/tickets` | `requireParticipant`. "Meus ingressos": para cada ingresso do participante, linha `data-testid="ticket-row"` com evento, status em rótulo (`data-testid="ticket-status"`) e código (`data-testid="ticket-code"`). |

Rótulos de status: `pending` "pendente", `confirmed` "confirmado", `declined` "recusado",
`cancelled` "cancelado", `refunded` "estornado".

### API de parceiros (F05) — contrato fixo do brief
Ver `docs/desafio.txt`, seção "API de parceiros". Ordem de verificação: chave (401) → corpo (422) →
evento (404) → vaga (409). `startsAt` em ISO 8601 com offset `-03:00`.

## 9. Formatos

- Dinheiro sempre em centavos (`int`) no banco/API; UI em `R$ 1.234,56`.
- Datas: armazenadas em `timestamptz`; entrada/saída em `-03:00` (Brasil sem horário de verão).
- IDs: `evt_` + 8 chars base36; `tkt_` + 10 chars base36; usuários `usr_` + 10 chars.
- Código do ingresso: 8 chars de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, único (retry em colisão).
  Check-in normaliza o código digitado com `trim().toUpperCase()`.

## 10. Testes e gates

- `npm run gates` (raiz) = `scripts/gates.sh`: sobe Postgres efêmero em projeto compose próprio
  (nome derivado do caminho do checkout, então worktrees não colidem), roda no container de testes
  `npm run typecheck && npm test`, derruba tudo com `-v`. Código de saída = resultado.
- Helpers em `app/test/helpers.ts`: `createTestApp(overrides?)`, `resetDb()`, `loginAs(app, email, password)`
  (retorna cookie), `createOrganizerEvent(...)`, `insertTicket(...)`.
- Toda feature entrega testes automatizados para os seus critérios verificáveis por código.
